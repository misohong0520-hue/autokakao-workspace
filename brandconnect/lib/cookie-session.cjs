/** 일반 브라우저에서 사용자가 복사한 쿠키만 읽는다. 브라우저 실행·계정 비밀번호 사용은 하지 않는다. */
function readCookieSession(env = process.env) {
  const aut = env.NAVER_NID_AUT?.trim() || env.NID_AUT?.trim();
  const ses = env.NAVER_NID_SES?.trim() || env.NID_SES?.trim();
  if (!aut || !ses)
    throw Object.assign(new Error("cookie_required"), {
      code: "cookie_required",
    });
  // Cookie 헤더에 개행·다른 쿠키를 주입할 수 없게 값만 허용한다.
  if (
    ![aut, ses].every(
      (v) => v.length <= 16384 && /^[\x21-\x3a\x3c-\x7e]+$/.test(v),
    )
  )
    throw Object.assign(new Error("invalid_cookie"), {
      code: "invalid_cookie",
    });
  const spaceId = env.NAVER_SPACE_ID?.trim() || null;
  if (spaceId && !/^[a-zA-Z0-9_-]{1,100}$/.test(spaceId))
    throw Object.assign(new Error("space_required"), {
      code: "space_required",
    });
  return { cookie: `NID_AUT=${aut}; NID_SES=${ses}`, spaceId };
}
module.exports = { readCookieSession };
