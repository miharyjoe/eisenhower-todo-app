import * as SQLite from 'expo-sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '@/constants/EisenhowerMatrix';

const DB_NAME = 'eisenhower.db';
const MIGRATION_FLAG = '@eisenhower_migrated_to_sqlite';

let dbInstance: SQLite.SQLiteDatabase | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) return dbInstance;

  const db = await SQLite.openDatabaseAsync(DB_NAME);
  await db.execAsync('PRAGMA journal_mode = WAL;');
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await runMigrations(db);
  await migrateFromAsyncStorage(db);

  dbInstance = db;
  return db;
}

interface Migration {
  version: number;
  up: (db: SQLite.SQLiteDatabase) => Promise<void>;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          priority TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          due_date TEXT,
          completed_at TEXT,
          sync_status TEXT NOT NULL DEFAULT 'pending',
          version INTEGER NOT NULL DEFAULT 1,
          last_synced_at TEXT,
          deleted_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_tasks_priority ON tasks(priority);
        CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
        CREATE INDEX IF NOT EXISTS idx_tasks_sync_status ON tasks(sync_status);
        CREATE INDEX IF NOT EXISTS idx_tasks_deleted_at ON tasks(deleted_at);
      `);
    },
  },
];

async function runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = await db.getAllAsync<{ version: number }>(
    'SELECT version FROM schema_migrations ORDER BY version'
  );
  const appliedVersions = new Set(applied.map((m) => m.version));

  for (const migration of MIGRATIONS) {
    if (!appliedVersions.has(migration.version)) {
      await migration.up(db);
      await db.runAsync(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        migration.version,
        new Date().toISOString()
      );
    }
  }
}

/**
 * One-time migration: moves existing tasks from AsyncStorage into SQLite,
 * then cleans up the old storage key so it doesn't run again.
 */
async function migrateFromAsyncStorage(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  try {
    const alreadyMigrated = await AsyncStorage.getItem(MIGRATION_FLAG);
    if (alreadyMigrated === 'true') return;

    const storedTasks = await AsyncStorage.getItem(STORAGE_KEYS.TASKS);
    if (storedTasks) {
      const tasks = JSON.parse(storedTasks);

      await db.withTransactionAsync(async () => {
        for (const task of tasks) {
          await db.runAsync(
            `INSERT OR IGNORE INTO tasks
              (id, title, description, priority, status, created_at, updated_at, due_date, completed_at, sync_status, version)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1)`,
            task.id,
            task.title,
            task.description || null,
            task.priority,
            task.status || 'pending',
            task.createdAt || new Date().toISOString(),
            task.updatedAt || new Date().toISOString(),
            task.dueDate || null,
            task.completedAt || null
          );
        }
      });
    }

    await AsyncStorage.setItem(MIGRATION_FLAG, 'true');
    await AsyncStorage.removeItem(STORAGE_KEYS.TASKS);
  } catch (error) {
    console.error('AsyncStorage → SQLite migration failed:', error);
  }
}

export async function closeDatabase(): Promise<void> {
  if (dbInstance) {
    await dbInstance.closeAsync();
    dbInstance = null;
  }
}
