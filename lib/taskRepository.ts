import uuid from 'react-native-uuid';
import { Task, TaskFormData, TaskStatus, Priority, SyncStatus } from '@/types';
import { getDatabase } from './database';

interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  created_at: string;
  updated_at: string;
  due_date: string | null;
  completed_at: string | null;
  sync_status: string;
  version: number;
  last_synced_at: string | null;
  deleted_at: string | null;
}

function rowToTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    priority: row.priority as Priority,
    status: row.status as TaskStatus,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    dueDate: row.due_date ? new Date(row.due_date) : undefined,
    completedAt: row.completed_at ? new Date(row.completed_at) : undefined,
    syncStatus: row.sync_status as SyncStatus,
    version: row.version,
    lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at) : undefined,
    deletedAt: row.deleted_at ? new Date(row.deleted_at) : undefined,
  };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function getAllTasks(): Promise<Task[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<TaskRow>(
    'SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY created_at DESC'
  );
  return rows.map(rowToTask);
}

export async function getTasksByPriority(priority: Priority): Promise<Task[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<TaskRow>(
    'SELECT * FROM tasks WHERE priority = ? AND deleted_at IS NULL ORDER BY created_at DESC',
    priority
  );
  return rows.map(rowToTask);
}

export async function getTaskById(id: string): Promise<Task | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<TaskRow>(
    'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
    id
  );
  return row ? rowToTask(row) : null;
}

export async function createTask(taskData: TaskFormData): Promise<Task> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  const id = uuid.v4() as string;

  await db.runAsync(
    `INSERT INTO tasks
      (id, title, description, priority, status, created_at, updated_at, due_date, sync_status, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    id,
    taskData.title.trim(),
    taskData.description?.trim() || null,
    taskData.priority,
    TaskStatus.PENDING,
    now,
    now,
    taskData.dueDate?.toISOString() ?? null,
    SyncStatus.PENDING
  );

  return (await getTaskById(id))!;
}

export async function updateTask(
  id: string,
  updates: Partial<Task>
): Promise<Task | null> {
  const db = await getDatabase();
  const existing = await getTaskById(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const newStatus = updates.status ?? existing.status;

  let completedAt: string | null =
    existing.completedAt?.toISOString() ?? null;
  if (updates.status === TaskStatus.COMPLETED) {
    completedAt = now;
  } else if (updates.status !== undefined) {
    completedAt = null;
  }

  await db.runAsync(
    `UPDATE tasks SET
       title = ?,
       description = ?,
       priority = ?,
       status = ?,
       updated_at = ?,
       due_date = ?,
       completed_at = ?,
       sync_status = ?,
       version = version + 1
     WHERE id = ? AND deleted_at IS NULL`,
    updates.title !== undefined ? updates.title.trim() : existing.title,
    updates.description !== undefined
      ? (updates.description?.trim() || null)
      : (existing.description ?? null),
    updates.priority ?? existing.priority,
    newStatus,
    now,
    updates.dueDate !== undefined
      ? (updates.dueDate?.toISOString() ?? null)
      : (existing.dueDate?.toISOString() ?? null),
    completedAt,
    SyncStatus.PENDING,
    id
  );

  return getTaskById(id);
}

/** Soft-delete: keeps the row so it can be synced to the server later. */
export async function deleteTask(id: string): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();

  await db.runAsync(
    `UPDATE tasks SET
       deleted_at = ?,
       updated_at = ?,
       sync_status = ?,
       version = version + 1
     WHERE id = ? AND deleted_at IS NULL`,
    now,
    now,
    SyncStatus.PENDING,
    id
  );
}

export async function toggleTaskStatus(id: string): Promise<Task | null> {
  const existing = await getTaskById(id);
  if (!existing) return null;

  const newStatus =
    existing.status === TaskStatus.COMPLETED
      ? TaskStatus.PENDING
      : TaskStatus.COMPLETED;

  return updateTask(id, { status: newStatus });
}

// ---------------------------------------------------------------------------
// Sync helpers — ready for future backend integration
// ---------------------------------------------------------------------------

/** Returns every row that the server hasn't seen yet (including soft-deletes). */
export async function getPendingSyncTasks(): Promise<Task[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<TaskRow>(
    'SELECT * FROM tasks WHERE sync_status = ?',
    SyncStatus.PENDING
  );
  return rows.map(rowToTask);
}

/** Mark a single task as synced after a successful server round-trip. */
export async function markTaskSynced(id: string): Promise<void> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  await db.runAsync(
    'UPDATE tasks SET sync_status = ?, last_synced_at = ? WHERE id = ?',
    SyncStatus.SYNCED,
    now,
    id
  );
}

/** Permanently remove soft-deleted rows that have already been synced. */
export async function purgeDeletedSyncedTasks(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    'DELETE FROM tasks WHERE deleted_at IS NOT NULL AND sync_status = ?',
    SyncStatus.SYNCED
  );
}

/** Upsert a task received from the server (used during pull-sync). */
export async function upsertFromServer(task: Task): Promise<void> {
  const db = await getDatabase();

  await db.runAsync(
    `INSERT INTO tasks
       (id, title, description, priority, status, created_at, updated_at,
        due_date, completed_at, sync_status, version, last_synced_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title       = excluded.title,
       description = excluded.description,
       priority    = excluded.priority,
       status      = excluded.status,
       updated_at  = excluded.updated_at,
       due_date    = excluded.due_date,
       completed_at= excluded.completed_at,
       sync_status = excluded.sync_status,
       version     = excluded.version,
       last_synced_at = excluded.last_synced_at,
       deleted_at  = excluded.deleted_at`,
    task.id,
    task.title,
    task.description ?? null,
    task.priority,
    task.status,
    task.createdAt.toISOString(),
    task.updatedAt.toISOString(),
    task.dueDate?.toISOString() ?? null,
    task.completedAt?.toISOString() ?? null,
    SyncStatus.SYNCED,
    task.version,
    new Date().toISOString(),
    task.deletedAt?.toISOString() ?? null
  );
}
