"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { DraftAssistant } from "@/components/draft-assistant";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspace } from "@/hooks/use-workspace";
import { errorText, execute, type Room } from "@/lib/api";

type SharedWindow = { title: string; hwnd: number; isMain: boolean };
type DraftResult = { ok: boolean; sent: boolean; staged?: boolean; status?: string };

const emptyHelp =
  "공유한 채팅창이 없습니다. PC 카카오톡에서 채팅창을 연 뒤 Windows 연결 프로그램에서 창 번호를 선택하고 새로고침하세요.";

function Failure({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">
      {errorText(error)}
    </p>
  ) : null;
}

function Preview({ title }: { title: string }) {
  const peek = useMutation({
    mutationFn: async () => {
      const result = await execute<{ room: string; lines: string[] }>({
        command: "peek",
        room: title,
      });
      if (result.room !== title || !Array.isArray(result.lines))
        throw Error("선택한 채팅창을 확인할 수 없습니다. 방 목록을 새로고침하세요.");
      return result.lines;
    },
    retry: false,
  });
  return (
    <div className="space-y-3">
      <p>PC에서 승인하면 선택한 창에 표시된 텍스트를 웹에서 볼 수 있습니다.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => peek.mutate()} disabled={peek.isPending}>
          화면 텍스트 보기
        </Button>
        {peek.data && <Button variant="outline" onClick={() => peek.reset()}>내용 닫기</Button>}
      </div>
      {peek.isPending && <p role="status">PC에서 조회 요청을 확인해 주세요.</p>}
      <Failure error={peek.error} />
      {peek.data && (
        <div className="max-h-80 space-y-2 overflow-auto rounded-lg bg-zinc-50 p-4 break-all">
          {peek.data.length ? peek.data.map((line, index) => (
            <p className="whitespace-pre-wrap" key={index}>{line}</p>
          )) : <p>이 창에서 확인할 수 있는 화면 텍스트가 없습니다.</p>}
        </div>
      )}
    </div>
  );
}

function WindowDraft({ rooms, loading }: { rooms: Room[]; loading: boolean }) {
  const selected = useWorkspace((state) => state.room);
  const room = rooms.find((r) => r.chatId === selected?.chatId && r.title === selected.title);
  const [text, setText] = useState("");
  const lock = useRef(false);
  const draft = useMutation({
    retry: false,
    mutationFn: async (stage: boolean) => {
      if (!room) throw Error("공유한 방을 먼저 선택하세요.");
      const result = await execute<DraftResult>({
        command: "send",
        transport: "window",
        room: room.title,
        chatId: room.chatId,
        user: room.accountId,
        text,
        me: false,
        dryRun: !stage,
        stage,
      });
      if (result?.ok !== true || result.sent !== false ||
          (stage ? result.staged !== true : result.status !== "dry-run"))
        throw Error("처리 결과가 확인되지 않았습니다. 다시 시도하기 전에 PC 입력창을 확인하세요.");
      return stage
        ? "카카오톡 입력창에 초안을 넣었습니다. 내용을 확인한 뒤 직접 Enter를 눌러 보내세요."
        : "입력할 창과 문장을 확인했습니다. 카카오톡에 입력하거나 전송하지 않았습니다.";
    },
    onSettled: () => { lock.current = false; },
  });
  const tooLong = text.length > 2000;
  const disabled = !room || loading || !text.trim() || tooLong || draft.isPending;
  function run(stage: boolean) {
    if (disabled || lock.current) return;
    lock.current = true;
    draft.mutate(stage);
  }
  function update(value: string) {
    setText(value);
    draft.reset();
  }
  return (
    <div className="space-y-4">
      <label className="block space-y-2">
        <span className="font-medium">입력할 채팅창</span>
        <select
          className="block h-10 w-full max-w-full rounded-lg border bg-white px-3"
          value={room?.chatId ?? ""}
          disabled={loading || draft.isPending}
          onChange={(event) => {
            const room = rooms.find((r) => r.chatId === event.target.value);
            useWorkspace.setState({ room: room ?? null });
            draft.reset();
          }}
        >
          <option disabled value="">공유한 방 선택</option>
          {rooms.map((r) => <option key={r.chatId} value={r.chatId}>{r.title}</option>)}
        </select>
      </label>
      <p>입력만 하기를 누르면 PC에서 대상과 문장을 승인할 수 있습니다. 전송하려면 카카오톡에서 내용을 확인하고 직접 Enter를 누르세요.</p>
      <Textarea
        aria-label="전송할 메시지"
        id="workspace-draft"
        rows={6}
        value={text}
        maxLength={2000}
        disabled={draft.isPending}
        placeholder="카카오톡에 입력할 문장을 작성하세요."
        onChange={(event) => update(event.target.value)}
      />
      <DraftAssistant text={text} disabled={draft.isPending} apply={update} />
      {tooLong && <p role="alert">문장을 2,000자 이내로 줄여 주세요.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={disabled} onClick={() => run(false)}>미발송 테스트</Button>
        <Button disabled={disabled} onClick={() => run(true)}>입력만 하기</Button>
      </div>
      {draft.isPending && <p role="status">{draft.variables ? "PC에서 입력 요청을 확인해 주세요." : "대상 창을 확인하고 있습니다…"}</p>}
      <Failure error={draft.error} />
      {draft.data && <p role="status" className="rounded-lg bg-emerald-50 p-3">{draft.data}</p>}
    </div>
  );
}

export default function OpenWindowsPanel({ view }: { view: "rooms" | "read" | "windows" | "send" }) {
  const { room, select, setView } = useWorkspace();
  const windows = useQuery({
    queryKey: ["shared-windows"],
    enabled: view === "windows",
    queryFn: async () => {
      const result = await execute<{ windows: SharedWindow[] }>({ command: "windows" });
      return result.windows.filter((w) => !w.isMain);
    },
  });
  const rooms = useQuery({
    queryKey: ["shared-rooms"],
    enabled: view !== "windows",
    queryFn: async () => {
      const result = await execute<{ source: string; rooms: Room[] }>({ command: "rooms" });
      if (result.source !== "open-windows") throw Error("PC 연결 방식이 변경됐습니다. 페이지를 새로고침하세요.");
      return result.rooms;
    },
  });
  const list = view === "windows" ? windows : rooms;
  const available = rooms.isError ? [] : rooms.data ?? [];
  const current = available.find((r) => r.chatId === room?.chatId && r.title === room.title);
  return (
    <section className="space-y-4 rounded-xl border bg-white p-4 text-sm leading-6 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-medium">Windows에서 직접 공유한 채팅창</p>
        <Button variant="outline" disabled={list.isFetching} onClick={() => void list.refetch()}>
          <RefreshCw /> 새로고침
        </Button>
      </div>
      <Failure error={list.error} />
      {list.isPending && <p role="status">공유한 채팅창을 확인하고 있습니다…</p>}
      {list.isSuccess && !list.data.length && <p role="status">{emptyHelp}</p>}
      {view === "rooms" && available.map((r) => (
        <div key={r.chatId} className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <h2 className="break-all font-semibold">{r.title}</h2>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => select(r)}>대화 조회</Button>
            <Button onClick={() => useWorkspace.setState({ room: r, view: "send" })}>초안 작성</Button>
          </div>
        </div>
      ))}
      {view === "read" && rooms.isSuccess && (current ? (
        <div className="space-y-4">
          <h2 className="break-all font-semibold">{current.title}</h2>
          <Preview key={current.chatId} title={current.title} />
          <Button variant="outline" onClick={() => setView("send")}>초안 작성</Button>
        </div>
      ) : (
        <Button variant="outline" onClick={() => setView("rooms")}>방 목록에서 선택</Button>
      ))}
      {view === "windows" && windows.isSuccess && windows.data.map((w) => (
        <div key={w.hwnd} className="space-y-2 border-t pt-4">
          <h2 className="break-all font-semibold">{w.title}</h2>
          <Preview title={w.title} />
        </div>
      ))}
      {view === "send" && <WindowDraft rooms={available} loading={rooms.isFetching} />}
    </section>
  );
}
