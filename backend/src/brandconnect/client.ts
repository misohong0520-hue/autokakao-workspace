import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { PurchaseProof } from "./domain";

const messages: Record<string, string> = {
  cookie_required: "brandconnect/.env에 NID_AUT·NID_SES 쿠키를 입력하세요.",
  invalid_cookie: "쿠키의 Value만 입력했는지 확인하세요.",
  auth_required:
    "네이버 쿠키 인증이 만료됐거나 거절됐습니다. 일반 브라우저에서 새 쿠키를 입력하세요.",
  space_required: "사용할 스페이스를 확인하고 NAVER_SPACE_ID를 지정하세요.",
  space_mismatch: "쿠키 계정과 지정한 스페이스가 일치하지 않습니다.",
};
export class NaverError extends Error {
  constructor(public code: string) {
    super(
      messages[code] ??
        "네이버 요청을 완료하지 못했습니다. 수집 기록을 확인하세요.",
    );
  }
}
/** 쿠키와 비밀번호는 자식 프로세스 밖으로 전달하지 않는다. stderr도 응답에 포함하지 않는다. */
export function naver<T = unknown>(
  command: string,
  input: Record<string, unknown> = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(
          new URL("../../../brandconnect/worker.cjs", import.meta.url),
        ),
      ],
      {
        cwd: fileURLToPath(new URL("../../../", import.meta.url)),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let output = "",
      oversized = false;
    const timer = setTimeout(() => child.kill(), 65000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 8 * 1024 * 1024) {
        oversized = true;
        child.kill();
      }
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.once("error", () => reject(new NaverError("worker_failed")));
    child.once("close", () => {
      clearTimeout(timer);
      try {
        if (oversized) throw new Error();
        const response = JSON.parse(output);
        if (!response.ok)
          return reject(
            new NaverError(
              typeof response.code === "string"
                ? response.code
                : "worker_failed",
            ),
          );
        resolve(response.result as T);
      } catch {
        reject(new NaverError("worker_failed"));
      }
    });
    child.stdin.end(JSON.stringify({ ...input, command }));
  });
}
export const rawProductSchema = z
  .object({
    id: z.union([
      z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
      z.number().int().nonnegative().safe(),
    ]),
    productName: z.string().min(1),
    salePrice: z.number().int().nonnegative().nullable().optional(),
    discountedSalePrice: z.number().int().nonnegative().nullable().optional(),
  })
  .passthrough();
export type RawProduct = z.infer<typeof rawProductSchema>;
const filtersSchema = z.object({
  category1Filters: z
    .array(
      z.object({
        category1Id: z.string().regex(/^\d+$/),
        category1Name: z.string(),
        count: z.number().int().nonnegative(),
      }),
    )
    .min(1),
});
export async function categories() {
  return filtersSchema.parse(await naver("filters")).category1Filters;
}
export function parsePage(value: unknown) {
  return z
    .object({
      data: z.array(rawProductSchema),
      paging: z.object({
        total: z.number().int().nonnegative(),
        nextCursor: z.string().nullable().optional(),
      }),
    })
    .parse(value);
}
export async function productPage(categoryId: string, cursor?: string) {
  return parsePage(await naver("products", { categoryId, cursor }));
}
export async function productDetail(externalId: string) {
  return rawProductSchema.parse(
    await naver("detail", { productId: externalId }),
  );
}
export async function verifyProduct(externalId: string) {
  const response = z
    .object({
      raw: rawProductSchema,
      proof: z
        .object({
          canonicalKey: z.string(),
          offerKey: z.string(),
          price: z.number().int().positive(),
          shipping: z.number().int().nonnegative(),
          available: z.boolean(),
          affiliateEligible: z.boolean(),
          optionVerified: z.boolean(),
          publicDiscount: z.boolean(),
          source: z.string(),
          description: z.string(),
        })
        .nullable(),
      reason: z.string().nullable(),
    })
    .parse(await naver("verify", { productId: externalId }));
  return { ...response, proof: response.proof as PurchaseProof | null };
}
export async function affiliateLink(externalId: string) {
  return z
    .object({
      url: z.url().refine((v) => v.startsWith("https://")),
      spaceId: z.string(),
    })
    .parse(await naver("link", { productId: externalId }));
}
