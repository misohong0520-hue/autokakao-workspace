/** Express 프로세스의 순차 작업 큐. 한 작업이 끝난 뒤 다음 작업을 실행한다.
 * 이 메모리 목록과 달리 실제 발송 결과는 protocol outbox에 영구 저장된다. */
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
export interface Job {
  id: string;
  command: string;
  state: "queued" | "running" | "done" | "failed";
  createdAt: string;
  finishedAt?: string;
  result?: unknown;
  error?: string;
}
export const events = new EventEmitter();
const jobs = new Map<string, Job>();
const keys = new Map<string, { id: string; fingerprint: string }>();
let tail = Promise.resolve();
function emit(job: Job) {
  events.emit("job", { ...job, result: undefined });
}
export function enqueue(
  command: string,
  work: () => Promise<unknown>,
  options?: { key: string; fingerprint: string; reuseCompleted?: boolean },
) {
  // 같은 ID의 같은 내용은 기존 작업을 재사용하며, 내용이 달라지면 409 충돌로 거절한다.
  if (options) {
    const previous = keys.get(options.key);
    if (previous) {
      if (previous.fingerprint !== options.fingerprint)
        throw Object.assign(
          new Error("같은 요청 ID에 다른 내용이 지정됐습니다."),
          { status: 409 },
        );
      const job = jobs.get(previous.id);
      if (
        job &&
        (["queued", "running"].includes(job.state) ||
          (options.reuseCompleted !== false && job.state === "done"))
      )
        return { ...job, result: undefined };
      keys.delete(options.key);
    }
  }
  if (
    [...jobs.values()].filter((j) => ["queued", "running"].includes(j.state))
      .length >= 50
  )
    throw new Error("작업 대기열이 가득 찼습니다.");
  for (const [id, job] of jobs)
    if (
      job.finishedAt &&
      Date.now() - Date.parse(job.finishedAt) > 30 * 60000
    ) {
      jobs.delete(id);
      for (const [key, value] of keys) if (value.id === id) keys.delete(key);
    }
  const job: Job = {
    id: randomUUID(),
    command,
    state: "queued",
    createdAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  if (options)
    keys.set(options.key, { id: job.id, fingerprint: options.fingerprint });
  emit(job);
  // 오류를 내부에서 처리해 실패한 한 작업 때문에 이후 큐까지 끊기지 않게 한다.
  tail = tail.then(async () => {
    job.state = "running";
    emit(job);
    try {
      job.result = await work();
      job.state = "done";
    } catch (e) {
      job.state = "failed";
      job.error = (e instanceof Error ? e.message : "실행 오류")
        .replace(/postgres(?:ql)?:\/\/\S+/gi, "[DB]")
        .slice(0, 2000);
    } finally {
      job.finishedAt = new Date().toISOString();
      emit(job);
    }
  });
  return { ...job, result: undefined };
}
export function getJob(id: string) {
  return jobs.get(id);
}
export function listJobs() {
  return [...jobs.values()]
    .reverse()
    .slice(0, 100)
    .map((j) => ({ ...j, result: undefined }));
}
