import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rename,
  rm,
} from "node:fs/promises";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  CARD_DESIGN_REVISION,
  cardFields,
  cardToken,
  type CardField,
  type ProductCardData,
} from "../../../shared/brandconnect-card";
import { decodeProtocolImage, imageDescription } from "../kakao/protocol-media";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const formatDir = resolve(root, ".ttj-kakao/brandconnect-card-format");
const registryFile = join(formatDir, "approved.json");
const digest = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const htmlEscape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function cardCaption(link: string) {
  const u = new URL(link);
  if (
    u.protocol !== "https:" ||
    u.hostname !== "naver.me" ||
    u.username ||
    u.password ||
    /[\r\n]/.test(link)
  )
    throw new Error("올바른 제휴 링크가 필요합니다.");
  return `상품 보기\n${link}`;
}

/** 실제 shadcn SSR 결과와 CSS를 한 HTML에 고정한다. 이 단계에만 개발 서버가 필요하다. */
export async function standaloneCardHtml(url: URL) {
  if (url.origin !== "http://127.0.0.1:3000")
    throw new Error("로컬 카드 페이지가 필요합니다.");
  const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error("카드 HTML을 불러오지 못했습니다.");
  let html = await response.text(),
    styles = 0;
  for (const match of [...html.matchAll(/<link\b[^>]*>/gi)]) {
    const link = match[0];
    if (!/rel="stylesheet"/.test(link)) {
      html = html.replace(link, "");
      continue;
    }
    const href = /href="([^"]+)"/.exec(link)?.[1];
    if (!href) throw new Error("카드 CSS 주소가 없습니다.");
    const cssUrl = new URL(href.replaceAll("&amp;", "&"), url);
    if (cssUrl.origin !== url.origin)
      throw new Error("로컬 CSS만 사용할 수 있습니다.");
    const css = await fetch(cssUrl);
    if (!css.ok) throw new Error("카드 CSS를 불러오지 못했습니다.");
    html = html.replace(
      link,
      `<style>${(await css.text()).replaceAll("</style", "<\\/style")}</style>`,
    );
    styles++;
  }
  if (!styles || !html.includes('id="hotdeal-card"'))
    throw new Error("카드 본문과 스타일을 확인하지 못했습니다.");
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
}

export function fillCardTemplate(template: string, data: ProductCardData) {
  cardCaption(data.link);
  if (
    !Number.isSafeInteger(data.price) ||
    data.price <= 0 ||
    data.selectionReasons.length !== 3
  )
    throw new Error("카드 가격·선정 근거가 부족합니다.");
  decodeProtocolImage(data.image);
  const values: Record<CardField, string> = {
    TITLE: data.title,
    STORE: data.store,
    IMAGE: data.image,
    LINK: data.link,
    PRICE: data.price.toLocaleString("ko-KR"),
    REFERENCE: data.referenceCost?.toLocaleString("ko-KR") ?? "",
    REFERENCE_VISIBLE: String(data.referenceCost !== null),
    DISCOUNT: data.discountPercent.toFixed(1),
    CHECKED: new Date(data.checkedAt).toLocaleString("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
    REASON_0_TITLE: data.selectionReasons[0].title,
    REASON_0_DETAIL: data.selectionReasons[0].detail,
    REASON_1_TITLE: data.selectionReasons[1].title,
    REASON_1_DETAIL: data.selectionReasons[1].detail,
    REASON_2_TITLE: data.selectionReasons[2].title,
    REASON_2_DETAIL: data.selectionReasons[2].detail,
  };
  for (const field of cardFields) {
    const token = cardToken(field);
    if (!template.includes(token))
      throw new Error(`카드 양식 필드 누락: ${field}`);
  }
  // 한 번만 치환한다. 상품명에 $& 또는 다른 필드 표시가 있어도 원문으로 남긴다.
  return template.replace(
    /__BC_([A-Z0-9_]+)__/g,
    (_token, field: CardField) => {
      if (!cardFields.includes(field))
        throw new Error("카드 양식에 알 수 없는 필드가 있습니다.");
      return htmlEscape(values[field]);
    },
  );
}

interface ApprovedFormat {
  version: 1;
  designRevision: number;
  templateFile: string;
  sha256: string;
  approvedAt: string;
  authorization: string;
  caption: string;
}
export async function approvedCardFormat() {
  const record = JSON.parse(
    await readFile(registryFile, "utf8"),
  ) as ApprovedFormat;
  if (
    record.version !== 1 ||
    record.designRevision !== CARD_DESIGN_REVISION ||
    record.caption !== "상품 보기\n{url}" ||
    resolve(record.templateFile) !==
      resolve(formatDir, `v${CARD_DESIGN_REVISION}.html`)
  )
    throw new Error("승인된 카드 양식을 확인하세요.");
  const html = await readFile(record.templateFile, "utf8");
  if (digest(html) !== record.sha256)
    throw new Error("승인한 카드 양식이 변경됐습니다.");
  return { record, html };
}
/** 사용자가 승인한 v5 양식을 보관한다. 이후 정규 발송은 웹 서버 없이 이 사본만 사용한다. */
export async function installApprovedCardFormat(
  publicationId: string,
  snapshotId?: string,
) {
  const url = new URL(`http://127.0.0.1:3000/hotdeals/card/${publicationId}`);
  url.searchParams.set("capture", "1");
  url.searchParams.set("template", "1");
  if (snapshotId) url.searchParams.set("snapshot", snapshotId);
  const html = await standaloneCardHtml(url);
  for (const field of cardFields)
    if (!html.includes(cardToken(field)))
      throw new Error(`카드 양식 필드 누락: ${field}`);
  await mkdir(formatDir, { recursive: true });
  const templateFile = resolve(formatDir, `v${CARD_DESIGN_REVISION}.html`);
  await writeFile(templateFile, html);
  const record: ApprovedFormat = {
    version: 1,
    designRevision: CARD_DESIGN_REVISION,
    templateFile,
    sha256: digest(html),
    approvedAt: new Date().toISOString(),
    authorization: "사용자 승인: 5개 모두 게시하고 정해진 시간에 5개씩 게시",
    caption: "상품 보기\n{url}",
  };
  const tmp = `${registryFile}.tmp`;
  await writeFile(tmp, JSON.stringify(record, null, 2) + "\n");
  await rename(tmp, registryFile);
  return record;
}

/** 내용에 맞는 높이를 먼저 측정한다. 긴 상품명도 지정 영역을 벗어나면 전송하지 않는다. */
export async function renderStandaloneCard(source: string, directory: string) {
  await mkdir(directory, { recursive: true });
  let html = source.replace(
    "</head>",
    `<style>html,body{margin:0;overflow:hidden}html{width:1080px;background:#0d0d0d}body{width:540px;transform:scale(2);transform-origin:top left}</style></head>`,
  );
  html = html.replace(
    "</body>",
    `<script>window.addEventListener('load',async()=>{await document.fonts.ready;const main=document.querySelector('.bc-hotdeal-canvas');const card=document.querySelector('#hotdeal-card');const r=card.getBoundingClientRect(),m=main.getBoundingClientRect();const height=Math.ceil(m.height/4)*4;const texts=[...card.querySelectorAll('h1,h2,p,a,img')];const ok=height>=1600&&height<=2160&&r.top>=20&&r.bottom<=height-20&&r.left>=20&&r.right<=1060&&[...card.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)&&texts.every(e=>{const b=e.getBoundingClientRect();return b.left>=r.left&&b.right<=r.right+1&&b.top>=r.top&&b.bottom<=r.bottom+1});document.body.dataset.layout=ok?'ok':'overflow';document.body.dataset.renderHeight=String(height);});</script></body>`,
  );
  const htmlFile = join(directory, "card.html"),
    pngFile = join(directory, "card.png");
  await writeFile(htmlFile, html);
  const profileRoot = resolve(root, ".ttj-kakao/card-render-profiles");
  await mkdir(profileRoot, { recursive: true });
  const profile = await mkdtemp(join(profileRoot, "profile-"));
  const edge = join(
    process.env["ProgramFiles(x86)"]!,
    "Microsoft/Edge/Application/msedge.exe",
  );
  const common = [
    "--headless",
    "--disable-gpu",
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-networking",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--virtual-time-budget=1800",
    `--user-data-dir=${profile}`,
  ];
  const options = {
    windowsHide: true,
    timeout: 45000,
    maxBuffer: 16 * 1024 * 1024,
  };
  try {
    const first = await exec(
      edge,
      [
        ...common,
        "--window-size=1080,2400",
        "--dump-dom",
        pathToFileURL(htmlFile).href,
      ],
      options,
    );
    const height = Number(/data-render-height="(\d+)"/.exec(first.stdout)?.[1]);
    if (!first.stdout.includes('data-layout="ok"') || !height)
      throw new Error("카드 글자·사진이 출력 영역을 벗어났습니다.");
    const result = await exec(
      edge,
      [
        ...common,
        `--window-size=1080,${height}`,
        "--dump-dom",
        `--screenshot=${pngFile}`,
        pathToFileURL(htmlFile).href,
      ],
      options,
    );
    if (!result.stdout.includes('data-layout="ok"'))
      throw new Error("최종 카드 배치를 확인하지 못했습니다.");
    const bytes = await readFile(pngFile),
      image = `data:image/png;base64,${bytes.toString("base64")}`;
    const media = imageDescription(decodeProtocolImage(image));
    if (media.width !== 1080 || media.height !== height)
      throw new Error("카드 이미지 크기가 일치하지 않습니다.");
    return { htmlFile, pngFile, media, image };
  } finally {
    // 이번 실행이 만든 작업 폴더 아래의 임시 프로필만 삭제한다.
    if (
      dirname(resolve(profile)) !== profileRoot ||
      !basename(profile).startsWith("profile-")
    )
      throw new Error("임시 프로필 경로를 확인하지 못했습니다.");
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 300,
    });
  }
}
export async function renderApprovedCard(
  data: ProductCardData,
  directory?: string,
) {
  const { record, html } = await approvedCardFormat();
  const output =
    directory ??
    resolve(
      root,
      ".ttj-kakao/brandconnect-cards",
      data.publicationId || randomUUID(),
    );
  const result = await renderStandaloneCard(
    fillCardTemplate(html, data),
    output,
  );
  await writeFile(
    join(output, "card.json"),
    JSON.stringify(
      {
        designRevision: record.designRevision,
        formatHash: record.sha256,
        snapshotId: data.snapshotId,
        title: data.title,
        price: data.price,
        checkedAt: data.checkedAt,
        caption: cardCaption(data.link),
        media: result.media,
      },
      null,
      2,
    ) + "\n",
  );
  return result;
}
