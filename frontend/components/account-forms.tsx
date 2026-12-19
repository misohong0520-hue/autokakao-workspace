import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import googleLogo from "./google-auth.png";
import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Send, ShieldCheck, Sparkles, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {startWindowsApp} from "@/lib/windows-session";

const primary =
  "h-11 w-full bg-yellow-300 font-semibold text-zinc-950 hover:bg-yellow-400";
const label = "grid gap-1.5 text-sm font-medium text-zinc-800";
const passwordHint = "비밀번호는 8~128자로 입력해 주세요.";

function postJson(path: string, data: object) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

async function authError(response: Response) {
  if (response.status === 429)
    return "요청이 많습니다. 잠시 후 다시 시도해 주세요.";
  const body = await response.json().catch(() => null);
  switch (body?.code) {
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "이미 가입한 이메일입니다. 로그인해 주세요.";
    case "INVALID_EMAIL":
      return "이메일 주소를 확인해 주세요.";
    case "INVALID_PASSWORD":
    case "INVALID_EMAIL_OR_PASSWORD":
      return "이메일 또는 비밀번호가 일치하지 않습니다.";
    case "EMAIL_NOT_VERIFIED":
      return "이메일 인증을 완료한 뒤 로그인해 주세요.";
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG":
      return passwordHint;
    default:
      return "계정 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
  }
}

const providers = {
  google: {
    label: "Google로 로그인",
    endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    color: "border-[#747775] bg-white text-[#1f1f1f] hover:bg-zinc-50",
  },
  kakao: {
    label: "카카오 로그인",
    endpoint: "https://kauth.kakao.com/oauth/authorize",
    color: "bg-[#fee500] text-black/85 hover:bg-[#f5dc00]",
  },
};
type Provider = keyof typeof providers;

function socialError(code: string) {
  switch (code) {
    case "access_denied":
      return "간편 로그인을 취소했습니다. 다른 방법으로도 로그인할 수 있어요.";
    case "account_not_linked":
      return "같은 이메일로 가입한 계정이 있습니다. 기존 가입 방법으로 로그인해 주세요.";
    case "state_not_found":
    case "state_mismatch":
    case "state_expired":
      return "로그인 시간이 지났거나 브라우저가 바뀌었습니다. 같은 창에서 다시 시도해 주세요.";
    case "email_not_found":
    case "email_not_verified":
      return "Google 계정에서 이메일 인증을 확인해 주세요.";
    default:
      return "간편 로그인을 완료하지 못했습니다. 다시 시도하거나 이메일로 로그인해 주세요.";
  }
}

export function LoginForm({
  onDone,
  socialFailure,
}: {
  onDone: () => void;
  socialFailure?: string;
}) {
  const [signup, setSignup] = useState(false);
  const [posting, setPosting] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const [redirecting, setRedirecting] = useState<Provider>();
  const [error, setError] = useState(() =>
    socialFailure ? socialError(socialFailure) : "",
  );
  const busy = posting || !!redirecting;
  const options = useQuery({
    queryKey: ["mission-providers"],
    retry: 1,
    queryFn: async ({ signal }): Promise<Record<Provider, boolean>> => {
      const response = await fetch("/api/auth/providers", {
        signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error();
      return response.json();
    },
  });
  const available = (["google", "kakao"] as const).filter(
    (id) => options.data?.[id],
  );
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  useEffect(() => {
    // 사용자가 인증 화면에서 브라우저의 뒤로 가기를 누르면 버튼을 다시 활성화한다.
    const restore = () => setRedirecting(undefined);
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  async function socialLogin(provider: Provider) {
    if (busy) return;
    if(provider==="kakao"){sessionStorage.removeItem("autokakao-windows-wake");startWindowsApp();}
    setRedirecting(provider);
    setError("");
    try {
      const response = await fetch("/api/auth/sign-in/social", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        setError(
          response.status === 429
            ? "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요."
            : "간편 로그인에 연결하지 못했습니다. 이메일로도 로그인할 수 있어요.",
        );
        setRedirecting(undefined);
        return;
      }
      const url = new URL((await response.json()).url);
      if (
        url.origin + url.pathname !== providers[provider].endpoint ||
        url.username ||
        url.password ||
        !url.searchParams.get("state") ||
        url.searchParams.get("redirect_uri") !==
          location.origin + "/api/auth/callback/" + provider
      )
        throw new Error();
      window.location.assign(url.href);
    } catch {
      setRedirecting(undefined);
      setError(
        "로그인 화면을 열지 못했습니다. 접속 주소를 확인하고 다시 시도해 주세요.",
      );
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    if (signup && (!name || name.length > 32)) {
      setError("이름은 1~32자로 입력해 주세요.");
      return;
    }
    const emailInput = event.currentTarget.elements.namedItem("email");
    if (
      !email ||
      !(emailInput instanceof HTMLInputElement) ||
      !emailInput.validity.valid
    ) {
      setError("이메일 주소를 확인해 주세요.");
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError(passwordHint);
      return;
    }
    setPosting(true);
    setError("");
    try {
      const response = signup
        ? await postJson("/api/auth/sign-up/email", { name, email, password })
        : await postJson("/api/auth/sign-in/email", { email, password });
      if (!response.ok) {
        setError(await authError(response));
        return;
      }
    } catch {
      setError("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
      return;
    } finally {
      setPosting(false);
    }
    onDone();
  }

  return (
    <form onSubmit={submit} method="post" noValidate aria-busy={busy}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {error && (
          <p ref={alert} role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {options.isPending ? (
          <p role="status" className="text-sm text-zinc-600">
            로그인 방법 확인 중…
          </p>
        ) : options.isError ? (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => void options.refetch()}
          >
            간편 로그인 다시 불러오기
          </button>
        ) : (
          available.length > 0 && (
            <div className="grid gap-2.5">
              {available.map((id) => (
                <Button
                  key={id}
                  type="button"
                  disabled={busy}
                  className={"h-11 gap-2.5 " + providers[id].color}
                  onClick={() => void socialLogin(id)}
                >
                  {id === redirecting ? (
                    <LoaderCircle className="animate-spin" aria-hidden />
                  ) : id === "google" ? (
                    <Image
                      src={googleLogo}
                      alt=""
                      unoptimized
                      className="h-auto w-5"
                    />
                  ) : (
                    <svg aria-hidden className="size-5" viewBox="0 0 24 24">
                      <path
                        fill="#000"
                        d="M12 2C5.925 2 1 5.891 1 10.692c0 3.019 1.953 5.68 4.918 7.24l-1.249 4.42c-.11.39.328.705.662.48l5.347-3.51c.434.041.875.062 1.322.062 6.075 0 11-3.891 11-8.692S18.075 2 12 2Z"
                      />
                    </svg>
                  )}
                  {id === redirecting
                    ? "로그인 화면 여는 중…"
                    : providers[id].label}
                </Button>
              ))}
              <p className="text-xs leading-5 text-zinc-600">
                간편 로그인 시 페이지가 이동합니다. 작성 중인 메시지는 먼저
                복사해 주세요.
              </p>
              <div className="flex items-center gap-3 text-xs text-zinc-500">
                <hr className="grow" />
                또는 이메일로 계속하기
                <hr className="grow" />
              </div>
            </div>
          )
        )}
        <p className="flex gap-2 text-xs leading-5 text-zinc-600">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          아래에는 워크스페이스 전용 비밀번호를 사용해 주세요.
        </p>
        {signup && (
          <label className={label}>
            이름
            <Input
              name="name"
              autoComplete="name"
              required
              maxLength={32}
              placeholder="워크스페이스에서 쓸 이름"
            />
          </label>
        )}
        <label className={label}>
          이메일
          <Input
            name="email"
            type="email"
            autoComplete="username"
            required
            placeholder="name@example.com"
          />
        </label>
        <label className={label}>
          비밀번호
          <Input
            key={signup ? "new" : "current"}
            name="password"
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            minLength={8}
            maxLength={128}
            required
            placeholder="8~128자"
          />
        </label>
        {signup && (
          <p className="flex items-center gap-2 text-sm text-zinc-600">
            <Sparkles className="size-4 text-amber-600" aria-hidden />
            가입하면 AI 크레딧 3개를 드려요.
          </p>
        )}
        <Button type="submit" className={primary} disabled={busy}>
          {posting && <LoaderCircle className="animate-spin" aria-hidden />}
          {signup
            ? posting
              ? "가입 중…"
              : "회원가입"
            : posting
              ? "로그인 중…"
              : "로그인"}
        </Button>
        <p className="text-center text-sm text-zinc-500">
          {signup ? "이미 계정이 있나요?" : "처음 오셨나요?"}{" "}
          <button
            type="button"
            className="font-semibold text-zinc-900 underline underline-offset-4"
            onClick={() => {
              setError("");
              setSignup(!signup);
            }}
          >
            {signup ? "로그인" : "회원가입"}
          </button>
        </p>
      </fieldset>
    </form>
  );
}

type Feedback = {
  id: string;
  area: string;
  rating: number;
  comment: string;
  createdAt: string;
};

const feedbackPath = "/mission-api/feedback";
const areas = ["전체", "대화 조회·검색", "메시지 전송", "카드뉴스·핫딜", "인증", "결제", "AI", "기타"];

async function feedbackError(response: Response) {
  if (response.status === 401)
    return "로그인이 만료되었습니다. 다시 로그인해 주세요.";
  const body = await response.json().catch(() => null);
  return typeof body?.error === "string" && body.error
    ? body.error
    : "피드백 요청을 처리하지 못했습니다.";
}

function FeedbackHistory() {
  const instance = useId();
  const history = useQuery({
    queryKey: ["mission-feedback", instance],
    gcTime: 0,
    queryFn: async ({ signal }): Promise<Feedback[]> => {
      const response = await fetch(feedbackPath, { signal, cache: "no-store" });
      if (!response.ok) throw new Error(await feedbackError(response));
      const { items } = await response.json();
      return items.slice(0, 10);
    },
  });

  if (history.isPending) return <p role="status">피드백을 불러오는 중…</p>;
  if (history.isError) {
    return (
      <div role="alert">
        {history.error instanceof TypeError ||
        history.error instanceof SyntaxError
          ? "피드백을 불러오지 못했습니다."
          : history.error.message}{" "}
        <button
          type="button"
          className="underline"
          onClick={() => void history.refetch()}
        >
          다시 시도
        </button>
      </div>
    );
  }
  if (!history.data.length) return <p>아직 보낸 피드백이 없습니다.</p>;
  return (
    <ul className="max-h-44 divide-y divide-zinc-100 overflow-y-auto">
      {history.data.map((item) => (
        <li key={item.id} className="py-2">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="font-semibold text-zinc-800">{item.area}</span>
            <Star className="size-3.5 text-amber-600" aria-hidden />
            {item.rating}점
            <time dateTime={item.createdAt} className="ml-auto">
              {new Date(item.createdAt).toLocaleDateString("ko-KR")}
            </time>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-all text-zinc-700">
            {item.comment}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function FeedbackForm() {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [revision, setRevision] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const area = new FormData(form).get("area");
    const text = comment.trim();
    if (!rating || !text || text.length > 1000) {
      setError(
        !rating
          ? "만족도를 선택해 주세요."
          : "의견은 1~1000자로 입력해 주세요.",
      );
      return;
    }
    setBusy(true);
    setError("");
    setSent(false);
    try {
      const response = await postJson(feedbackPath, {
        area,
        rating,
        comment: text,
      });
      if (response.status !== 201) {
        setError(await feedbackError(response));
        return;
      }
      form.reset();
      setComment("");
      setRating(0);
      setSent(true);
      setRevision((value) => value + 1);
    } catch {
      setError("피드백을 보내지 못했습니다. 연결 상태를 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 text-sm text-zinc-600">
      <form
        onSubmit={submit}
        method="post"
        noValidate
        onChange={() => setSent(false)}
        aria-busy={busy}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
            <label className={label + " min-w-24 flex-1"}>
              항목
              <select
                name="area"
                className="h-10 rounded-lg border border-zinc-300 bg-white px-3"
              >
                {areas.map((area) => (
                  <option key={area}>{area}</option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend className="font-medium text-zinc-800">
                만족도 {rating > 0 && `· ${rating}점`}
              </legend>
              <div className="mt-1.5 flex">
                {[1, 2, 3, 4, 5].map((score) => (
                  <label
                    key={score}
                    className="grid size-10 cursor-pointer place-items-center"
                  >
                    <input
                      className="peer sr-only"
                      type="radio"
                      name="rating"
                      aria-label={`${score}점`}
                      value={score}
                      checked={rating === score}
                      onChange={() => setRating(score)}
                      required
                    />
                    <Star
                      aria-hidden
                      className={`size-6 rounded-sm peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-600 ${score <= rating ? "fill-yellow-300 text-amber-500" : "text-zinc-400"}`}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <label className={label}>
            <span className="flex justify-between">
              의견
              <span className="text-xs font-normal tabular-nums text-zinc-500">
                {comment.length}/1000
              </span>
            </span>
            <Textarea
              name="comment"
              className="min-h-24 max-h-44"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={1000}
              required
              placeholder="어떤 점이 좋았거나 불편했나요?"
            />
            <span className="text-xs font-normal text-zinc-500">
              이름, 연락처 등 개인정보는 적지 마세요.
            </span>
          </label>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          {sent && (
            <p role="status" className="text-emerald-700">
              피드백을 보냈습니다. 감사합니다.
            </p>
          )}
          <Button type="submit" disabled={busy} className={primary}>
            {busy ? (
              <LoaderCircle className="animate-spin" aria-hidden />
            ) : (
              <Send aria-hidden />
            )}
            {busy ? "보내는 중…" : "피드백 보내기"}
          </Button>
        </fieldset>
      </form>
      <section className="space-y-2 border-t border-zinc-200 pt-4">
        <h3 className="font-semibold text-zinc-900">최근 보낸 피드백</h3>
        <FeedbackHistory key={revision} />
      </section>
    </div>
  );
}
