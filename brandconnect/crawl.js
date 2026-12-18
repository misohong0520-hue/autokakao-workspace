/** 호환 진입점. 직접 실행하면 새 쿠키 기반 전체 수집 CLI를 호출한다.
 * 개별 조회·링크 함수 export는 유지하며, 자동 운영은 backend/src/brandconnect에서 담당한다. */
const { spawn } = require("node:child_process");
const path = require("path");
const axios = require("axios");
const { readCookieSession } = require("./lib/cookie-session.cjs");

try {
  process.loadEnvFile(path.join(__dirname, ".env"));
} catch (e) {
  // .env 파일이 없으면 이미 설정된 환경변수를 그대로 사용
}

// 크롤링할 카테고리 (categoryIdMap의 키 중 하나, 빈 값이면 랜덤. 숫자 ID 직접 입력도 가능)
const SELECTED_CATEGORY = "";

// 크롤링할 상품 개수 (fetchProducts가 항상 100개를 페이지 단위로 받아오므로 최대 100)
const LIMIT = 100;

// 카테고리별 ID 매핑
const categoryIdMap = {
  패션의류: "50000000",
  "생활/건강": "50000008",
  "디지털/가전": "50000003",
  식품: "50000006",
  "화장품/미용": "50000002",
  패션잡화: "50000001",
  "가구/인테리어": "50000004",
  "스포츠/레저": "50000007",
  "출산/육아": "50000005",
  "여가/생활편의": "50000009",
};

// 실제 최신 Chrome UA 하나로 고정 (세션 내내 동일 — 요청마다 바뀌면 오히려 봇 신호가 됨)
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36";

// 호환 함수: 비밀번호나 브라우저 프로필 대신 사용자가 입력한 쿠키만 읽는다.
const getLoginData = () => {
  try {
    const data = readCookieSession();
    return { cookieString: data.cookie, spaceId: data.spaceId };
  } catch {
    return null;
  }
};

// input: selectedCategory(string, 빈 값 또는 카테고리명 또는 숫자ID), map(categoryIdMap)
// output: { categoryId: string, categoryName: string } | null (매핑 실패 시 null)
const pickCategory = (selectedCategory, map) => {
  const names = Object.keys(map);
  if (names.length === 0) return null;

  if (!selectedCategory) {
    const categoryName = names[Math.floor(Math.random() * names.length)];
    return { categoryId: map[categoryName], categoryName };
  }

  if (/^\d+$/.test(selectedCategory)) {
    const matchedName = names.find((name) => map[name] === selectedCategory);
    return matchedName
      ? { categoryId: selectedCategory, categoryName: matchedName }
      : null;
  }

  const categoryId = map[selectedCategory];
  return categoryId ? { categoryId, categoryName: selectedCategory } : null;
};

// input: categoryId(string), limit(number), cookieString(string), spaceId(string)
// output: Promise<object> (네이버 쇼핑 커넥트 상품 API 원본 응답 데이터)
// 인증 쿠키와 spaceId를 함께 보내는 상품 조회다. 401은 호출자에게 전파하며 main에서 자동 재로그인하지 않는다.
const fetchProducts = async (categoryId, limit, cookieString, spaceId) => {
  try {
    const requestLimit = limit < 100 ? "100" : limit.toString();
    const response = await axios.get(
      "https://gw-brandconnect.naver.com/affiliate/query/shopping-promotions/products",
      {
        params: { category1Id: categoryId, limit: requestLimit },
        headers: {
          "accept-language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
          origin: "https://brandconnect.naver.com",
          priority: "u=1, i",
          referer: `https://brandconnect.naver.com/${spaceId}/affiliate/products/event`,
          "sec-ch-ua":
            '"Not;A=Brand";v="99", "Google Chrome";v="139", "Chromium";v="139"',
          "sec-ch-ua-mobile": "?0",
          "sec-ch-ua-platform": '"macOS"',
          "sec-fetch-dest": "empty",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-site",
          "user-agent": USER_AGENT,
          "x-space-id": spaceId,
          "sec-fetch-storage-access": "active",
          cookie: cookieString,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error("API 요청 오류:", error.message);
    if (error.response) {
      console.log("Status Code:", error.response.status);
      if (error.response.status === 401) {
        const authError = new Error("Authentication failed");
        authError.code = 401;
        throw authError;
      }
    }
    throw error;
  }
};

// input: productId(number|string), cookieString(string), spaceId(string)
// output: Promise<string|null> (생성된 어필리에이트 URL, 실패 시 null)
const createAffiliateUrl = async (productId, cookieString, spaceId) => {
  try {
    // CORS 프리플라이트 흉내 (실패해도 무시)
    await axios
      .options(
        "https://gw-brandconnect.naver.com/affiliate/command/affiliate-urls",
        {
          params: { affiliateProductId: productId.toString() },
          headers: {
            "accept-language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
            "access-control-request-headers": "content-type,x-space-id",
            "access-control-request-method": "POST",
            origin: "https://brandconnect.naver.com",
            priority: "u=1, i",
            referer: `https://brandconnect.naver.com/${spaceId}/affiliate/products`,
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "cors",
            "sec-fetch-site": "same-site",
            "user-agent": USER_AGENT,
            cookie: cookieString,
          },
        },
      )
      .catch(() => {});

    const postResponse = await axios.post(
      `https://gw-brandconnect.naver.com/affiliate/command/affiliate-urls?affiliateProductId=${productId}`,
      {},
      {
        headers: {
          accept: "application/json, text/plain, */*",
          "accept-language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
          "content-type": "application/json",
          origin: "https://brandconnect.naver.com",
          priority: "u=1, i",
          referer: `https://brandconnect.naver.com/${spaceId}/affiliate/products`,
          "sec-ch-ua":
            '"Not;A=Brand";v="99", "Google Chrome";v="139", "Chromium";v="139"',
          "sec-ch-ua-mobile": "?0",
          "sec-ch-ua-platform": '"macOS"',
          "sec-fetch-dest": "empty",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-site",
          "user-agent": USER_AGENT,
          "x-space-id": spaceId,
          cookie: cookieString,
        },
      },
    );

    return postResponse.data?.url || null;
  } catch (error) {
    console.error(
      `어필리에이트 URL 생성 실패 (ID: ${productId}):`,
      error.message,
    );
    return null;
  }
};

// input: apiResponseData(object, fetchProducts 반환값), cookieString(string), spaceId(string), limit(number)
// output: Promise<Array<object>> (한글 키로 변환되고 어필리에이트URL이 채워진 상품 목록, limit개로 제한)
// 조회된 상품별로 제휴 URL을 병렬 생성한 뒤 화면용 한글 필드로 바꾼다. 개별 URL 실패는 null로 남긴다.
const buildProductList = async (
  apiResponseData,
  cookieString,
  spaceId,
  limit,
) => {
  const products = Array.isArray(apiResponseData?.data)
    ? apiResponseData.data
    : [];
  if (products.length === 0) return [];

  const selected =
    products.length > limit
      ? [...products].sort(() => 0.5 - Math.random()).slice(0, limit)
      : products;

  const affiliateUrls = await Promise.all(
    selected.map((product) =>
      createAffiliateUrl(product.id, cookieString, spaceId),
    ),
  );

  const formatNumber = (num) =>
    num === null || num === undefined ? null : num.toLocaleString("ko-KR");

  return selected.map((product, index) => ({
    상품ID: product.id,
    활성화여부: product.enabled,
    커미션율:
      product.commissionRate != null ? `${product.commissionRate}%` : null,
    프로모션커미션율:
      product.promotionCommissionRate != null
        ? `${product.promotionCommissionRate}%`
        : null,
    제휴스토어ID: product.affiliateStoreId,
    스토어명: product.storeName,
    브랜드스토어여부: product.brandStore,
    스토어상태: product.storeStatus,
    제휴스토어페널티: product.affiliateStorePenalty,
    상품명: product.productName,
    판매가격:
      product.salePrice != null ? `${formatNumber(product.salePrice)}원` : null,
    할인가격:
      product.discountedSalePrice != null
        ? `${formatNumber(product.discountedSalePrice)}원`
        : null,
    할인율:
      product.discountedRate != null ? `${product.discountedRate}%` : null,
    대표이미지URL: product.representativeProductImageUrl,
    기타이미지URL: product.otherProductImageUrls,
    상품URL: product.productUrl,
    상품설명URL: product.productDescriptionUrl,
    상품상태: product.productStatus,
    단축URL: product.shortenUrl,
    URL생성일: product.urlCreatedAt,
    프로모션: product.promotion,
    MVP타겟상품여부: product.mvpTargetCommissionPolicyProduct ?? null,
    간접커미션여부: product.indirectCommission?.enabled ?? null,
    간접커미션율:
      product.indirectCommission?.creatorCommissionRate != null
        ? `${product.indirectCommission.creatorCommissionRate}%`
        : null,
    리뷰수: product.reviewInfo?.totalReviewCount ?? null,
    리뷰평점: product.reviewInfo?.averageReviewScore ?? null,
    어필리에이트URL: affiliateUrls[index] || null,
  }));
};

// node crawl.js는 제휴 링크를 대량 생성하지 않고 새 전체 수집기로 연결한다.
const main = () =>
  new Promise((resolve, reject) => {
    const root = path.resolve(__dirname, "..");
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        path.join(root, "scripts/brandconnect/main.ts"),
        "collect",
      ],
      { cwd: root, windowsHide: true, stdio: "inherit" },
    );
    child.once("error", () =>
      reject(new Error("수집 worker를 시작하지 못했습니다.")),
    );
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error("수집 상태를 확인하세요.")),
    );
  });

// 직접 실행할 때만 동작 (테스트에서 require 가능하도록 가드)
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

module.exports = {
  getLoginData,
  pickCategory,
  fetchProducts,
  createAffiliateUrl,
  buildProductList,
  main,
};
