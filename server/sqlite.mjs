// Local integration tests and the standalone server use exactly the hosted SQL schema.
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function openStore(filename = ':memory:') {
  const sql = new DatabaseSync(filename)
  sql.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL')
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='accounts'").get()) {
    const schema = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8')
    sql.exec('BEGIN IMMEDIATE;\n' + schema + '\nCOMMIT;')
  }
  function prepare(query, args=[]) {
    return {
      bind: (...values) => prepare(query, values),
      first: () => sql.prepare(query).get(...args) ?? null,
      run: () => ({ meta: sql.prepare(query).run(...args) }),
      all: () => ({ results: sql.prepare(query).all(...args) }),
    }
  }
  return {
    prepare,
    async batch(statements) {
      sql.exec('BEGIN IMMEDIATE')
      try {
        const result = statements.map(statement => statement.run())
        sql.exec('COMMIT')
        return result
      } catch(error) {
        sql.exec('ROLLBACK')
        throw error
      }
    },
    close: () => sql.close(),
  }
}
