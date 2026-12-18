import { createHmac } from "node:crypto";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";

const loginInput = z.strictObject({
  provider: z.enum(["google", "kakao"]),
  callbackURL: z.literal("/").optional(),
  errorCallbackURL: z.literal("/?social=error").optional(),
  disableRedirect: z.literal(true).optional(),
});
const internalDomain = "@kakao.autokakao.invalid";
const internalEmail = (value) =>
  typeof value === "string" &&
  value.trim().toLowerCase().endsWith(internalDomain);
const displayName = (value) =>
  Array.from(value?.trim() || "워크스페이스 회원")
    .slice(0, 32)
    .join("");

export function socialCredentials(env) {
  const result = {};
  for (const provider of ["google", "kakao"]) {
    const prefix = provider.toUpperCase();
    const clientId = env[prefix + "_CLIENT_ID"]?.trim();
    const clientSecret = env[prefix + "_CLIENT_SECRET"]?.trim();
    if (clientId && clientSecret) result[provider] = { clientId, clientSecret };
  }
  return result;
}

// 로그인만 사용하므로 외부 서비스의 토큰은 DB에 보관하지 않는다.
async function omitTokens() {
  return {
    data: {
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    },
  };
}

export function socialOptions(origin, secret, credentials) {
  const { google, kakao } = credentials;
  const errorCallbackURL = origin + "/?social=error";
  // 카카오 이메일 동의 없이도 Better Auth가 요구하는 고유 주소를 부여한다.
  const alias = (id) =>
    createHmac("sha256", secret)
      .update("kakao:" + id)
      .digest("hex") + internalDomain;
  return {
    onAPIError: { errorURL: errorCallbackURL },
    socialProviders: {
      ...(google && {
        google: {
          ...google,
          prompt: "select_account",
          includeGrantedScopes: false,
          mapProfileToUser: (profile) => ({
            name: displayName(profile.name),
            image: undefined,
          }),
        },
      }),
      ...(kakao && {
        kakao: {
          ...kakao,
          disableDefaultScope: true,
          scope: ["profile_nickname"],
          mapProfileToUser: (profile) => ({
            name: displayName(profile.kakao_account?.profile?.nickname),
            email: alias(profile.id),
            emailVerified: false,
            image: undefined,
          }),
        },
      }),
    },
    user: {
      validateUserInfo({ user, source }) {
        if (source.method !== "oauth") return;
        if (source.oauth?.providerId === "kakao") {
          const id = source.oauth.profile?.id;
          if (
            Number.isSafeInteger(id) &&
            id > 0 &&
            user.email === alias(id) &&
            user.emailVerified === false
          )
            return;
          return { error: "invalid_kakao_profile" };
        }
        if (!user.email || internalEmail(user.email) || !user.emailVerified)
          return { error: "email_not_verified" };
      },
    },
    account: {
      accountLinking: { enabled: false },
      updateAccountOnSignIn: false,
    },
    databaseHooks: {
      account: {
        create: { before: omitTokens },
        update: { before: omitTokens },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/social") {
          const input = loginInput.safeParse(ctx.body);
          if (!input.success)
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_SOCIAL_REQUEST",
              message: "Invalid sign-in request.",
            });
          const { provider } = input.data;
          if (!credentials[provider])
            throw new APIError("NOT_FOUND", {
              code: "PROVIDER_NOT_FOUND",
              message: "Provider is not configured.",
            });
          return {
            context: {
              body: {
                provider,
                callbackURL: origin + "/",
                errorCallbackURL,
                disableRedirect: true,
              },
            },
          };
        }
        if (
          (ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email") &&
          internalEmail(ctx.body?.email)
        )
          throw new APIError("BAD_REQUEST", {
            code: "INVALID_EMAIL",
            message: "Use a valid email address.",
          });
      }),
    },
  };
}
