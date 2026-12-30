import type { DbEngine } from "@/lib/db/schema";
import {
  ValidationError,
  quoteIdentifier,
  validateDdlIdentifier,
} from "@/lib/validators";

export interface VisualColumnInput {
  name: string;
  type: string;
  nullable?: boolean;
  primaryKey?: boolean;
  unique?: boolean;
  defaultValue?: string | null;
}

const ALLOWED_SQL_TYPES = new Set([
  "TEXT",
  "VARCHAR",
  "CHAR",
  "CHARACTER",
  "CHARACTER VARYING",
  "INT",
  "INT2",
  "INT4",
  "INT8",
  "INTEGER",
  "BIGINT",
  "SMALLINT",
  "TINYINT",
  "MEDIUMINT",
  "SERIAL",
  "BIGSERIAL",
  "SMALLSERIAL",
  "BOOLEAN",
  "BOOL",
  "NUMERIC",
  "DECIMAL",
  "REAL",
  "FLOAT",
  "FLOAT4",
  "FLOAT8",
  "DOUBLE",
  "DOUBLE PRECISION",
  "BPCHAR",
  "DATE",
  "TIME",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "TIMESTAMP WITH TIME ZONE",
  "TIMESTAMP WITHOUT TIME ZONE",
  "DATETIME",
  "UUID",
  "JSON",
  "JSONB",
  "BLOB",
  "BYTEA",
  "BINARY",
  "VARBINARY",
  "INET",
  "CIDR",
  "INTERVAL",
  "MONEY",
  "CLOB",
  "LONGTEXT",
  "MEDIUMTEXT",
  "TINYTEXT",
]);

const ALLOWED_DEFAULT_EXPRS = new Set([
  "CURRENT_TIMESTAMP",
  "CURRENT_DATE",
  "NOW()",
  "TRUE",
  "FALSE",
  "NULL",
]);

function validateColumnType(rawType: string): string {
  const trimmed = rawType.trim();
  const match = trimmed.match(/^([A-Za-z][A-Za-z0-9_ ]{0,35}?)(\(\d+(?:,\s*\d+)?\))?$/);
  if (!match) {
    throw new ValidationError(
      `Invalid column type "${rawType}". Use standard SQL types like TEXT, INTEGER, BIGINT, BOOLEAN, TIMESTAMP, VARCHAR(255), NUMERIC(10,2).`
    );
  }
  const baseNormalized = match[1].trim().replace(/\s+/g, " ").toUpperCase();
  const precision = match[2] ? match[2].replace(/\s+/g, "") : "";
  if (!ALLOWED_SQL_TYPES.has(baseNormalized)) {
    throw new ValidationError(
      `Unsupported column type "${rawType}". Use standard SQL types like TEXT, INTEGER, BIGINT, BOOLEAN, TIMESTAMP, VARCHAR(255), NUMERIC(10,2).`
    );
  }
  return `${baseNormalized}${precision}`;
}

function formatDefaultClause(
  engine: DbEngine,
  rawDefault: string | null | undefined
): string {
  if (rawDefault === undefined || rawDefault === null) return "";
  const trimmed = rawDefault.trim();
  if (!trimmed) return "";

  const upper = trimmed.toUpperCase();
  if (ALLOWED_DEFAULT_EXPRS.has(upper)) {
    return ` DEFAULT ${upper}`;
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return ` DEFAULT ${trimmed}`;
  }
  const clean = trimmed.replace(/\0/g, "");
  if (engine === "mysql" || engine === "mariadb") {
    const escaped = clean
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\x1a/g, "\\Z");
    return ` DEFAULT '${escaped}'`;
  }
  return ` DEFAULT '${clean.replace(/'/g, "''")}'`;
}

function formatTableRef(
  engine: DbEngine,
  tableName: string,
  schema?: string
): string {
  const cleanTable = validateDdlIdentifier(tableName, "identifier");
  if (engine === "postgres" && schema && schema.trim()) {
    const cleanSchema = validateDdlIdentifier(schema.trim(), "identifier");
    return `${quoteIdentifier("postgres", cleanSchema)}.${quoteIdentifier(
      "postgres",
      cleanTable
    )}`;
  }
  return quoteIdentifier(engine, cleanTable);
}

export function buildCreateTableSql(params: {
  engine: DbEngine;
  tableName: string;
  schema?: string;
  columns: VisualColumnInput[];
}): string {
  const { engine, tableName, schema, columns } = params;
  if (engine === "mongodb" || engine === "redis") {
    throw new ValidationError(
      `SQL CREATE TABLE is not supported for engine "${engine}"`
    );
  }
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new ValidationError("At least one column is required");
  }

  const seenCols = new Set<string>();
  const pkCols: string[] = [];
  const colDefs: string[] = [];

  for (const col of columns) {
    const colName = validateDdlIdentifier(col.name, "identifier");
    if (seenCols.has(colName)) {
      throw new ValidationError(`Duplicate column name "${colName}"`);
    }
    seenCols.add(colName);

    const colType = validateColumnType(col.type);
    const parts: string[] = [quoteIdentifier(engine, colName), colType];

    if (col.primaryKey) {
      pkCols.push(quoteIdentifier(engine, colName));
    }
    if (!col.nullable && !col.primaryKey) {
      parts.push("NOT NULL");
    }
    if (col.unique && !col.primaryKey) {
      parts.push("UNIQUE");
    }
    const defClause = formatDefaultClause(engine, col.defaultValue);
    if (defClause) {
      parts.push(defClause.trim());
    }
    colDefs.push(`  ${parts.join(" ")}`);
  }

  if (pkCols.length > 0) {
    colDefs.push(`  PRIMARY KEY (${pkCols.join(", ")})`);
  }

  const tableRef = formatTableRef(engine, tableName, schema);
  return `CREATE TABLE ${tableRef} (\n${colDefs.join(",\n")}\n);`;
}

export function buildAddColumnSql(params: {
  engine: DbEngine;
  tableName: string;
  schema?: string;
  column: VisualColumnInput;
}): string {
  const { engine, tableName, schema, column } = params;
  if (engine === "mongodb" || engine === "redis") {
    throw new ValidationError(
      `SQL ALTER TABLE is not supported for engine "${engine}"`
    );
  }

  const colName = validateDdlIdentifier(column.name, "identifier");
  const colType = validateColumnType(column.type);
  const tableRef = formatTableRef(engine, tableName, schema);
  const parts: string[] = [quoteIdentifier(engine, colName), colType];

  if (!column.nullable) {
    parts.push("NOT NULL");
  }
  const defClause = formatDefaultClause(engine, column.defaultValue);
  if (defClause) {
    parts.push(defClause.trim());
  }

  return `ALTER TABLE ${tableRef} ADD COLUMN ${parts.join(" ")};`;
}

export function buildDropTableSql(params: {
  engine: DbEngine;
  tableName: string;
  schema?: string;
}): string {
  const { engine, tableName, schema } = params;
  if (engine === "mongodb" || engine === "redis") {
    throw new ValidationError(
      `SQL DROP TABLE is not supported for engine "${engine}"`
    );
  }

  const tableRef = formatTableRef(engine, tableName, schema);
  return `DROP TABLE ${tableRef};`;
}
