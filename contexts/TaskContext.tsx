import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  ReactNode,
} from 'react';

import { Task, TaskFormData, TaskContextType, Priority } from '@/types';
import * as TaskRepository from '@/lib/taskRepository';

const TaskContext = createContext<TaskContextType | undefined>(undefined);

export const useTaskContext = () => {
  const context = useContext(TaskContext);
  if (!context) {
    throw new Error('useTaskContext must be used within a TaskProvider');
  }
  return context;
};

interface TaskProviderProps {
  children: ReactNode;
}

export const TaskProvider: React.FC<TaskProviderProps> = ({ children }) => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadTasks();
  }, []);

  const loadTasks = async () => {
    try {
      setLoading(true);
      const dbTasks = await TaskRepository.getAllTasks();
      setTasks(dbTasks);
    } catch (err) {
      setError('Failed to load tasks');
      console.error('Error loading tasks:', err);
    } finally {
      setLoading(false);
    }
  };

  const addTask = async (taskData: TaskFormData) => {
    try {
      const newTask = await TaskRepository.createTask(taskData);
      setTasks((prev) => [newTask, ...prev]);
      setError(null);
    } catch (err) {
      setError('Failed to add task');
      console.error('Error adding task:', err);
    }
  };

  const updateTask = async (id: string, updates: Partial<Task>) => {
    try {
      const updatedTask = await TaskRepository.updateTask(id, updates);
      if (updatedTask) {
        setTasks((prev) => prev.map((t) => (t.id === id ? updatedTask : t)));
        setError(null);
      }
    } catch (err) {
      setError('Failed to update task');
      console.error('Error updating task:', err);
    }
  };

  const deleteTask = async (id: string) => {
    try {
      await TaskRepository.deleteTask(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
      setError(null);
    } catch (err) {
      setError('Failed to delete task');
      console.error('Error deleting task:', err);
    }
  };

  const toggleTaskStatus = async (id: string) => {
    try {
      const updatedTask = await TaskRepository.toggleTaskStatus(id);
      if (updatedTask) {
        setTasks((prev) => prev.map((t) => (t.id === id ? updatedTask : t)));
        setError(null);
      }
    } catch (err) {
      setError('Failed to toggle task status');
      console.error('Error toggling task status:', err);
    }
  };

  const getTasksByQuadrant = useCallback(
    (priority: Priority): Task[] => {
      return tasks.filter((task) => task.priority === priority);
    },
    [tasks]
  );

  const value: TaskContextType = {
    tasks,
    addTask,
    updateTask,
    deleteTask,
    toggleTaskStatus,
    getTasksByQuadrant,
    loading,
    error,
  };

  return (
    <TaskContext.Provider value={value}>{children}</TaskContext.Provider>
  );
};
