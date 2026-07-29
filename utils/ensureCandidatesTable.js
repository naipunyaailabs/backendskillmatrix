// Creates the Candidates table and brings it up to the current shape.
//
// This project has no migration framework and sequelize.sync() is broken for
// MSSQL here, so schema changes are idempotent raw SQL. Two dialect constraints
// shape everything below, both hit for real on this project:
//
//   1. `ALTER COLUMN ... CHECK (...)` is not valid T-SQL — Sequelize emits it for
//      ENUM columns and it fails. matchStatus is therefore a plain NVARCHAR and
//      the allowed set lives in JS (MATCH_STATUSES).
//   2. Statements must be awaited in order. The previous call site was
//      fire-and-forget, so an ALTER could race the CREATE on a cold boot.
//
// apiResponseId is deliberately NOT a foreign key: ApiResponses is already
// reachable from Users, and a second cascade path is rejected by SQL Server.

const MATCH_STATUSES = ['skipped', 'pending', 'matched', 'failed'];

const NEW_COLUMNS = [
  ['matchStatus', 'NVARCHAR(16) NULL'],
  ['matchError', 'NVARCHAR(1024) NULL'],
  ['apiResponseId', 'CHAR(36) NULL'],
  ['matchedAt', 'DATETIME2 NULL'],
];

async function ensureCandidatesTable(sequelize) {
  await sequelize.query(`IF OBJECT_ID('Candidates', 'U') IS NULL
  CREATE TABLE Candidates (
    id CHAR(36) PRIMARY KEY DEFAULT NEWID(),
    userId CHAR(36) NOT NULL,
    name NVARCHAR(255),
    email NVARCHAR(255),
    phone NVARCHAR(64),
    source NVARCHAR(32),
    sourceUrl NVARCHAR(1024),
    jobDescriptionId CHAR(36) NULL,
    resumeId CHAR(36) NULL,
    parsedData NVARCHAR(MAX) DEFAULT '{}',
    dedupeHash NVARCHAR(128) UNIQUE,
    createdAt DATETIME2 DEFAULT GETDATE(),
    updatedAt DATETIME2 DEFAULT GETDATE()
  )`);

  for (const [column, definition] of NEW_COLUMNS) {
    await sequelize.query(
      `IF COL_LENGTH('Candidates','${column}') IS NULL ALTER TABLE Candidates ADD ${column} ${definition};`
    );
  }

  // Every capture that predates matching was never matched against anything.
  await sequelize.query(`UPDATE Candidates SET matchStatus = 'skipped' WHERE matchStatus IS NULL;`);
}

module.exports = { ensureCandidatesTable, MATCH_STATUSES };
