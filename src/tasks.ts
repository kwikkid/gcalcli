import { tasks_v1 } from "googleapis";

const TASK_LIST_NAME = "gcal-mcp";

/**
 * Find the "gcal-mcp" task list, or create it if it doesn't exist.
 * Returns the task list ID.
 */
export async function getOrCreateTaskList(
  tasks: tasks_v1.Tasks
): Promise<string> {
  const res = await tasks.tasklists.list({ maxResults: 100 });
  const lists = res.data.items ?? [];
  const existing = lists.find((l) => l.title === TASK_LIST_NAME);
  if (existing?.id) return existing.id;

  const created = await tasks.tasklists.insert({
    requestBody: { title: TASK_LIST_NAME },
  });
  if (!created.data.id) throw new Error("Failed to create task list");
  return created.data.id;
}

/**
 * Create a new task in the given list.
 * dueDate is YYYY-MM-DD; the Tasks API stores only the date portion.
 */
export async function createTask(
  tasks: tasks_v1.Tasks,
  listId: string,
  title: string,
  notes?: string,
  dueDate?: string
): Promise<tasks_v1.Schema$Task> {
  const requestBody: tasks_v1.Schema$Task = {
    title,
    status: "needsAction",
  };
  if (notes) requestBody.notes = notes;
  if (dueDate) requestBody.due = `${dueDate}T00:00:00.000Z`;

  const res = await tasks.tasks.insert({ tasklist: listId, requestBody });
  return res.data;
}

/**
 * List tasks in the given list.
 * If showCompleted is true, includes completed tasks (requires showHidden: true too).
 */
export async function listTasks(
  tasks: tasks_v1.Tasks,
  listId: string,
  showCompleted = false
): Promise<tasks_v1.Schema$Task[]> {
  const allItems: tasks_v1.Schema$Task[] = [];
  let pageToken: string | undefined;

  do {
    const res = await tasks.tasks.list({
      tasklist: listId,
      maxResults: 100,
      showCompleted,
      showHidden: showCompleted,
      pageToken,
    });
    if (res.data.items) allItems.push(...res.data.items);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return allItems;
}

/**
 * Update writable fields on a task. Only provided fields are changed.
 */
export async function updateTask(
  tasks: tasks_v1.Tasks,
  listId: string,
  taskId: string,
  updates: Partial<
    Pick<tasks_v1.Schema$Task, "title" | "notes" | "due" | "status" | "completed">
  >
): Promise<tasks_v1.Schema$Task> {
  const res = await tasks.tasks.patch({
    tasklist: listId,
    task: taskId,
    requestBody: updates,
  });
  return res.data;
}

/**
 * Mark a task as completed.
 */
export async function completeTask(
  tasks: tasks_v1.Tasks,
  listId: string,
  taskId: string
): Promise<tasks_v1.Schema$Task> {
  const res = await tasks.tasks.patch({
    tasklist: listId,
    task: taskId,
    requestBody: {
      status: "completed",
      completed: new Date().toISOString(),
    },
  });
  return res.data;
}

/**
 * Get tasks completed today (within the local day for the given timezone).
 */
export async function getTasksCompletedToday(
  tasks: tasks_v1.Tasks,
  listId: string,
  timeZone: string
): Promise<tasks_v1.Schema$Task[]> {
  // Get start of today in the given timezone
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayStr = formatter.format(now); // YYYY-MM-DD
  const todayStart = new Date(`${todayStr}T00:00:00`);
  const todayEnd = new Date(`${todayStr}T23:59:59`);

  const allItems: tasks_v1.Schema$Task[] = [];
  let pageToken: string | undefined;

  do {
    const res = await tasks.tasks.list({
      tasklist: listId,
      showCompleted: true,
      showHidden: true,
      completedMin: todayStart.toISOString(),
      completedMax: todayEnd.toISOString(),
      maxResults: 100,
      pageToken,
    });
    if (res.data.items) allItems.push(...res.data.items);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return allItems;
}
