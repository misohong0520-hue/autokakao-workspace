/** 로그인 흐름의 공개 진입점은 login이다. 프로필/쿠키 복원 → 상태 확인 → 필요 시 로그인 → 저장 순서다.
 * cookies.json은 쿠키·스토리지 원문이며 카카오 DPAPI 저장소와 별개다. 브라우저 수명도 이 모듈이 관리한다. */
const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const os = require("os");
const axios = require("axios");
const { handleAccountProtection } = require('./account-protection-module');

// Chrome 실행 파일 경로 찾기 함수
function findChromePath() {
  const platform = os.platform();
  let chromePaths = [];

  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';

    chromePaths = [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
  } else if (platform === 'darwin') {
    chromePaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    ];
  } else {
    chromePaths = [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    ];
  }

  for (const chromePath of chromePaths) {
    if (fs.existsSync(chromePath)) {
      return chromePath;
    }
  }

  console.log('Chrome을 찾을 수 없습니다. 기본 설정을 사용합니다.');
  return null;
}

// 쿠키 파일 경로 가져오기
// 계정별 브라우저 프로필 폴더(browser-profile/<userId>_browser/)에 쿠키 JSON을 함께 보관한다.
// login()의 userDataDir 계산과 동일한 경로 규칙 (path.dirname(__dirname) = 프로젝트 루트)
function getCookieFilePath(userId) {
  const profileDir = path.join(path.dirname(__dirname), 'browser-profile', `${userId}_browser`);
  if (!fs.existsSync(profileDir)) {
    fs.mkdirSync(profileDir, { recursive: true });
  }
  return path.join(profileDir, 'cookies.json');
}

// 임시 브라우저 프로필 디렉토리 생성
function createTempProfilePath() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'naver-login-'));
}

// 로컬 스토리지 데이터 추출
async function getLocalStorage(page) {
  try {
    const localStorage = await page.evaluate(() => {
      const items = {};
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        items[key] = window.localStorage.getItem(key);
      }
      return items;
    });
    return localStorage;
  } catch (error) {
    console.error('로컬 스토리지 추출 오류:', error);
    return {};
  }
}

// 세션 스토리지 데이터 추출
async function getSessionStorage(page) {
  try {
    const sessionStorage = await page.evaluate(() => {
      const items = {};
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const key = window.sessionStorage.key(i);
        items[key] = window.sessionStorage.getItem(key);
      }
      return items;
    });
    return sessionStorage;
  } catch (error) {
    console.error('세션 스토리지 추출 오류:', error);
    return {};
  }
}

// 로컬 스토리지 데이터 복원
async function setLocalStorage(page, data) {
  try {
    await page.evaluate((storageData) => {
      Object.keys(storageData).forEach(key => {
        window.localStorage.setItem(key, storageData[key]);
      });
    }, data);
  } catch (error) {
    console.error('로컬 스토리지 복원 오류:', error);
  }
}

// 세션 스토리지 데이터 복원
async function setSessionStorage(page, data) {
  try {
    await page.evaluate((storageData) => {
      Object.keys(storageData).forEach(key => {
        window.sessionStorage.setItem(key, storageData[key]);
      });
    }, data);
  } catch (error) {
    console.error('세션 스토리지 복원 오류:', error);
  }
}

// 블로그 ID 추출 함수
async function extractBlogId(cookies) {
  try {
    const cookieString = cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');

    const response = await axios.get('https://section.blog.naver.com/ajax/BlogUserInfo.naver', {
      headers: {
        'accept': 'application/json, text/plain, */*',
        'accept-language': 'ko,en-US;q=0.9,en;q=0.8',
        'cache-control': 'no-cache',
        'cookie': cookieString,
        'pragma': 'no-cache',
        'referer': 'https://section.blog.naver.com/BlogHome.naver',
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36'
      }
    });

    let responseData = response.data;
    if (typeof responseData === 'string') {
      responseData = responseData.replace(/^\)\]\}',\n/, '');
      responseData = JSON.parse(responseData);
    }

    if (responseData.result) {
      const { hasOpenedBlog, domainIdOrUserId, blogNo } = responseData.result;

      if (hasOpenedBlog === true && domainIdOrUserId) {
        console.log(`✅ 블로그 ID: ${domainIdOrUserId}`);
        return domainIdOrUserId;
      } else if (hasOpenedBlog === false) {
        console.log(`❌ 블로그 미개설 (userId: ${domainIdOrUserId})`);
        return null;
      }
    }

    console.log('❌ 블로그 ID를 찾을 수 없습니다.');
    return null;
  } catch (error) {
    console.error('❌ 블로그 ID 추출 오류:', error.message);
    return null;
  }
}

// 쿠키(배열|문자열) → Cookie 헤더 문자열
const toCookieString = (cookies) =>
  Array.isArray(cookies)
    ? cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ')
    : typeof cookies === 'string' ? cookies : '';

// me API 응답 → spaceId (없으면 null, )
// 2026-08 실측: space.spaceId 우선, 없으면 activeSpaceIds[0] fallback
const pickSpaceId = (data) => data?.space?.spaceId ?? data?.activeSpaceIds?.[0] ?? null;

// 네이버 브랜드 커넥트 space-id 추출 (JSON API 방식)
// 2026-08 실측: brandconnect.naver.com이 CSR(RSC)로 전환되어 HTML에 __NEXT_DATA__가 더 이상 없음
//               → gw-brandconnect me API가 spaceId를 JSON으로 직접 제공
// 상품 API에서 요구하는 spaceId를 현재 로그인한 계정의 me API 응답에서 찾는다. 없으면 null을 반환한다.
async function extractSpaceId(cookies) {
  try {
    const cookieString = toCookieString(cookies);

    const response = await axios.get('https://gw-brandconnect.naver.com/brand-connect/query/me', {
      headers: {
        'accept': 'application/json, text/plain, */*',
        'accept-language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
        'cookie': cookieString,
        'origin': 'https://brandconnect.naver.com',
        'referer': 'https://brandconnect.naver.com/',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
      },
      maxRedirects: 5,
      validateStatus: () => true
    });

    if (response.status !== 200) {
      console.error(`Space ID 추출 실패: 브랜드 커넥트 응답 상태 ${response.status} (로그인/가입 상태를 확인해주세요)`);
      return null;
    }

    const spaceId = pickSpaceId(response.data);
    if (!spaceId) {
      console.log('브랜드 커넥트 스페이스가 없습니다 (가입/스페이스 생성 필요)');
      return null;
    }

    console.log(`Space ID 추출 성공: ${spaceId}`);
    return String(spaceId);
  } catch (error) {
    console.error('Space ID 추출 오류:', error.message);
    return null;
  }
}

// JSON 파일에 쿠키와 스토리지 데이터 저장
async function saveLoginData(page, userId) {
  try {
    await page.goto('https://www.naver.com', { waitUntil: 'networkidle0', timeout: 30000 });

    const cookies = await page.cookies();
    const localStorage = await getLocalStorage(page);
    const sessionStorage = await getSessionStorage(page);
    const spaceId = await extractSpaceId(cookies);
    const blogId = await extractBlogId(cookies);

    const loginData = {
      cookies: cookies,
      localStorage: localStorage,
      sessionStorage: sessionStorage,
      userAgent: await page.evaluate(() => navigator.userAgent),
      spaceId: spaceId,
      blogId: blogId,
      savedAt: new Date().toISOString()
    };

    fs.writeFileSync(getCookieFilePath(userId), JSON.stringify(loginData, null, 2));
    return true;
  } catch (error) {
    console.error('로그인 데이터 저장 오류:', error);
    return false;
  }
}

// JSON 파일에서 쿠키와 스토리지 데이터 불러오기
async function loadLoginData(page, userId) {
  const cookieFilePath = getCookieFilePath(userId);
  if (fs.existsSync(cookieFilePath)) {
    try {
      const dataString = fs.readFileSync(cookieFilePath);
      const loginData = JSON.parse(dataString);

      // 구버전 호환성 체크
      if (Array.isArray(loginData)) {
        await page.setCookie(...loginData);
        return true;
      }

      // 신버전 데이터 처리
      if (loginData.cookies) {
        await page.setCookie(...loginData.cookies);
      }

      await page.goto('https://www.naver.com', { waitUntil: 'networkidle0', timeout: 30000 });

      if (loginData.localStorage) {
        await setLocalStorage(page, loginData.localStorage);
      }

      if (loginData.sessionStorage) {
        await setSessionStorage(page, loginData.sessionStorage);
      }

      return true;
    } catch (error) {
      console.error("로그인 데이터 로드 오류:", error);
      return false;
    }
  }
  return false;
}

// 로그인 상태 확인 (개선된 버전)
async function checkLoginStatus(page) {
  try {
    await page.goto("https://www.naver.com", {
      waitUntil: "networkidle0",
      timeout: 30000,
    });

    // 1. "화면에 보이는" 로그인 버튼 존재 여부 확인
    //    네이버 메인에는 로그인 상태에서도 항상 DOM에 남아 있는 숨은 로그인 링크
    //    (a.btn_login[data-clk="sug.cxlogin"])가 있다. display/visibility는 정상값이지만
    //    렌더 크기가 0x0이므로 반드시 getBoundingClientRect()로 가시성을 판정해야 한다.
    const loginButtonExists = await page.evaluate(() => {
      const loginSelectors = [
        'a[class*="link_login"][href*="nidlogin.login"]', // 해시 독립 (2026-07-16 실측)
        '.MyView-module__my_login___tOTgr', // 메인 로그인 버튼
        'a[href*="nid.naver.com/nidlogin.login"]', // 로그인 링크
        '.link_login', // 로그인 링크 클래스
        '.gnb_login', // GNB 로그인
      ];

      const isVisibleLoginButton = (selector) => {
        try {
          const element = document.querySelector(selector);
          if (!element) return false;
          const text = element.textContent || element.innerText || '';
          const looksLikeLogin = text.includes('로그인') || element.href?.includes('nidlogin');
          if (!looksLikeLogin) return false;
          const rect = element.getBoundingClientRect?.() || { width: 0, height: 0 };
          return rect.width > 0 && rect.height > 0; // 0x0 = 숨은 요소 → 무시
        } catch (e) {
          return false; // 선택자 오류 무시
        }
      };

      return loginSelectors.some(isVisibleLoginButton);
    });

    // 2. 프로필/마이 영역 존재 여부 확인
    const profileExists = await page.evaluate(() => {
      const profileSelectors = [
        '.MyView-module__my_area___j_4_D', // 마이 영역
        '.MyView-module__profile_area___2wQg4', // 프로필 영역
        '.MyView-module__user_info___1wWqg', // 사용자 정보
        '.gnb_my', // 기존 GNB 마이 영역
        '.my_area', // 마이 영역 일반
        '[class*="my_area"]', // 마이 영역 포함 클래스
        '[class*="profile"]', // 프로필 포함 클래스
      ];

      for (const selector of profileSelectors) {
        try {
          const element = document.querySelector(selector);
          if (element) {
            return true;
          }
        } catch (e) {
          // 선택자 오류 무시
        }
      }
      return false;
    });

    // 3. 로그인 상태 판단
    //    (1) 보이는 로그인 버튼 존재 → 미로그인
    //    (2) 없고 프로필 영역 존재 → 로그인됨
    //    (3) 둘 다 없음 → 기존 폴백 유지("로그인 버튼 없음 = 로그인됨")
    //    (2)와 (3)의 결과가 같으므로 최종식은 !loginButtonExists (profileExists는 보조 신호/로깅)
    const isLoggedIn = !loginButtonExists;

    if (isLoggedIn) {
      console.log("✅ 이미 로그인된 상태입니다.");
      return true;
    } else {
      console.log("❌ 로그인이 필요합니다.");
      return false;
    }
  } catch (error) {
    console.error("로그인 상태 확인 중 에러:", error);
    return false;
  }
}

// 계정 정지/차단 상태 확인 함수
async function checkAccountSuspension(page, userId) {
  try {
    // 2초 대기 (정지 메시지가 나타날 시간)
    await new Promise(resolve => setTimeout(resolve, 2000));

    const currentUrl = page.url();

    let suspensionFound = false;
    let suspensionReason = '';

    // 페이지 텍스트에서 정지 메시지 확인
    try {
      const pageText = await page.evaluate(() => document.body.textContent || document.body.innerText || '');

      if (pageText && checkSuspensionText(pageText)) {
          suspensionFound = true;

          // 관련 문구만 추출
          const suspensionPhrases = [
            '정지된 계정', '차단된 계정', '일시정지', '이용정지',
            '계정이 정지', '계정이 차단', '서비스 이용이 제한',
            '약관 위반', '부정 이용', '스팸 활동', '임시정지',
            '영구정지', '영구차단', '계정 잠금', '사용 중지',
            '접근이 차단', '이용이 차단', '이용이 정지'
          ];

          for (const phrase of suspensionPhrases) {
            if (pageText.includes(phrase)) {
              const startIndex = Math.max(0, pageText.indexOf(phrase) - 50);
              const endIndex = Math.min(pageText.length, pageText.indexOf(phrase) + 100);
              suspensionReason = pageText.substring(startIndex, endIndex).trim();
              console.log(`🚫 정지 키워드 "${phrase}" 발견!`);
              break;
            }
          }

          if (!suspensionReason) {
            suspensionReason = '계정 정지/차단 상태 (상세 내용 확인 필요)';
          }

          console.log(`📋 페이지에서 정지 메시지 확인: ${suspensionReason.substring(0, 100)}`);
        }
    } catch (e) {
      console.log('페이지 텍스트 확인 중 오류:', e.message);
    }

    // URL 패턴으로 확인

    // URL 패턴으로 확인
    if (!suspensionFound) {
      const currentUrl = page.url();
      if (currentUrl.includes('block') || currentUrl.includes('suspend') ||
          currentUrl.includes('error') || currentUrl.includes('restriction')) {
        suspensionFound = true;
        suspensionReason = `URL에서 정지 상태 감지: ${currentUrl}`;
        console.log(`🚫 URL에서 정지 상태 감지`);
      }
    }

    return {
      isSuspended: suspensionFound,
      reason: suspensionReason,
      accountId: userId
    };

  } catch (error) {
    console.log('계정 정지 확인 중 오류:', error.message);
    return { isSuspended: false, reason: '', accountId: userId };
  }
}

// 정지/차단 관련 텍스트 패턴 확인
function checkSuspensionText(text) {
  if (!text) return false;

  const suspensionPatterns = [
    '정지된 계정',
    '차단된 계정',
    '일시정지',
    '이용정지',
    '계정이 정지',
    '계정이 차단',
    '서비스 이용이 제한',
    '약관 위반으로 인한',
    '부정 이용이 감지',
    '스팸 활동이 감지',
    '계정이 잠금',
    '계정이 블록',
    '계정 사용이 제한',
    '로그인이 제한',
    '일시적으로 사용이 제한',
    '규정 위반',
    '이용약관 위반',
    '커뮤니티 가이드라인 위반',
  ];

  const lowerText = text.toLowerCase();
  const patterns = suspensionPatterns.concat([
    'account suspended',
    'account blocked',
    'account locked',
    'account restricted',
    'temporarily suspended',
    'access denied',
    'service restricted',
  ]);

  return patterns.some(pattern =>
    text.includes(pattern) || lowerText.includes(pattern.toLowerCase())
  );
}

// 실제 로그인 수행
// 로그인 페이지의 오류·보호/정지 상태를 검사하고 성공 경로에서 saveLoginData를 호출한다.
// true 반환과 쿠키 파일 저장 성공은 별개다. 현재 코드는 saveLoginData의 boolean 반환값을 검사하지 않는다.
async function performLogin(page, userId, userPw) {
  try {
    await page.goto("https://nid.naver.com/nidlogin.login", {
      waitUntil: "networkidle0",
      timeout: 30000,
    });

    await page.waitForSelector("#id", { visible: true, timeout: 15000 });

    // 캡차 회피 (레퍼런스 실측): value 직접 대입 금지.
    // 네이버는 keydown/keypress 없이 value만 바뀌는 입력을 봇으로 판정해 리캡차를 띄운다.
    // → 실제 클릭으로 포커스 후 한 글자씩 진짜 키 이벤트(isTrusted:true) + 80~200ms 랜덤 지연.
    const humanKeyDelay = () => 80 + Math.floor(Math.random() * 120);
    const typeLikeHuman = (selector, text) =>
      [...text].reduce(
        (prev, ch) =>
          prev
            .then(() => page.keyboard.type(ch))
            .then(() => new Promise((resolve) => setTimeout(resolve, humanKeyDelay()))),
        page.click(selector)
      );

    await typeLikeHuman("#id", userId);

    await new Promise((resolve) => setTimeout(resolve, humanKeyDelay() * 3));

    await typeLikeHuman("#pw", userPw);

    // 로그인 상태 유지 (2026-07-16 실측)
    // #loginStay는 1x1px로 숨겨진 checkbox → 직접 클릭 불가, aria-checked로 상태만 판독
    // 실제 클릭 대상은 보이는 라벨 label.login_stay (이미 체크면 클릭하지 않아 해제 방지)
    const keepAriaChecked = await page.evaluate(
      () => document.querySelector('#loginStay')?.getAttribute('aria-checked') ?? null
    );
    if (keepAriaChecked !== 'true') {
      await page.waitForSelector('label.login_stay', { visible: true, timeout: 5000 });
      await page.click('label.login_stay');
    }

    // 로그인 버튼 (2026-07-16 실측)
    // 레이아웃에 따라 #loginBtn_row / #loginBtn_column 중 하나만 보임
    // (#loginBtn_column이 DOM상 먼저 오면서 숨김일 수 있어 가시성 확인 후 클릭)
    const loginBtnHandles = await page.$$('#loginBtn_row, #loginBtn_column');
    const visibleFlags = await Promise.all(
      loginBtnHandles.map((handle) =>
        page.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return el.offsetParent !== null || (rect.width > 0 && rect.height > 0);
        }, handle)
      )
    );
    const visibleIndex = visibleFlags.findIndex((visible) => visible === true);
    const loginButton = visibleIndex >= 0 ? loginBtnHandles[visibleIndex] : loginBtnHandles[0];
    if (!loginButton) {
      console.log("로그인 버튼을 찾지 못했습니다 (#loginBtn_row / #loginBtn_column)");
      return false;
    }
    await loginButton.click();

    await new Promise((resolve) => setTimeout(resolve, 3000));

    // 1. 일반적인 로그인 에러 확인 (2026-07-16 실측: 신규 .form_message.error 우선 + 레거시 fallback)
    //    보이는(width>0 && height>0) + 텍스트 있는 첫 요소만 실제 에러로 간주 (숨김 에러 무시)
    const errorMessage = await page.evaluate(() => {
      const els = [
        ...document.querySelectorAll(
          '.form_message.error, #err_common .error_message, .login_error_wrap .error_message'
        ),
      ];
      const hit = els.find((el) => {
        const rect = el.getBoundingClientRect();
        const text = (el.innerText || el.textContent || '').trim();
        return rect.width > 0 && rect.height > 0 && text.length > 0;
      });
      return hit ? (hit.innerText || hit.textContent || '').trim() : null;
    });
    if (errorMessage) {
      console.log("로그인 에러 발생:", errorMessage);
      return false;
    }

    // 2. 계정 보호 조치 확인 (보호조치 해제 페이지 감지)
    const currentUrl = page.url();
    const pageText = await page.evaluate(() => document.body.textContent || document.body.innerText || '');

    if (currentUrl.includes('idSafetyRelease') ||
        pageText.includes('회원님의 아이디를 보호하고 있습니다') ||
        pageText.includes('개인정보보호 및 도용으로 인한 피해를 예방하기 위해')) {
      console.log(`🚨 계정 보호 조치 감지됨: ${userId}`);

      // 보호된 계정 처리 (account-protection-module 사용)
      const { moveProtectedAccount } = require('./account-protection-module');
      const moveResult = moveProtectedAccount(userId, '보호조치');

      if (moveResult.success) {
        console.log(`📝 보호된 계정 ${userId}가 check_id.txt로 이동되었습니다.`);
      }

      return false;
    }

    // 3. 계정 정지/차단 메시지 확인
    const suspensionInfo = await checkAccountSuspension(page, userId);

    if (suspensionInfo.isSuspended) {
      console.log(`🚫 계정 정지 감지: ${suspensionInfo.reason}`);

      // 정지된 계정 처리 (account-protection-module 사용)
      const { moveProtectedAccount } = require('./account-protection-module');
      const suspensionReason = `계정정지: ${suspensionInfo.reason}`;
      const moveResult = moveProtectedAccount(userId, suspensionReason);

      if (moveResult.success) {
        console.log(`📝 정지된 계정 ${userId}가 check_id.txt로 이동되었습니다.`);
      }

      return false;
    }

    // 3. 로그인 성공 시 데이터 저장
    await saveLoginData(page, userId);
    return true;
  } catch (error) {
    console.error("로그인 중 에러 발생:", error);
    return false;
  }
}

// 로그인 모듈 메인 함수
// 계정별 영구 프로필로 브라우저를 열고 저장 쿠키를 먼저 시도한다. 반환값은 브라우저가 아닌 성공 여부다.
async function login(userId, userPw) {
  const userDataDir = path.resolve(path.dirname(__dirname), 'browser-profile', `${userId}_browser`);
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }

  const chromePath = findChromePath();
  // 캡차 회피 (레퍼런스 stealth.js 방침): headful 실제 Chrome에서는 UA를 위장하지 않는다.
  // 랜덤 UA는 같은 프로필로 매번 다른 UA가 찍혀 오히려 이상 트래픽으로 잡힌다.

  const browserOptions = {
    headless: false,
    ignoreHTTPSErrors: true,
    defaultViewport: null,
    // puppeteer 기본 인자 --enable-automation 제거 (navigator.webdriver=true 및 자동화 배너 유발)
    ignoreDefaultArgs: ["--enable-automation"],
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-infobars",
      "--disable-blink-features=AutomationControlled",
      "--lang=ko-KR",
      "--ignore-certificate-errors",
      "--start-maximized",
      "--disable-dev-shm-usage",
      "--disable-features=Translate,VizDisplayCompositor",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-default-apps",
      "--disable-popup-blocking",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--disable-ipc-flooding-protection",
      "--remote-debugging-port=0",
    ],
    userDataDir: userDataDir,
  };

  if (chromePath) {
    browserOptions.executablePath = chromePath;
  }

  // Chrome 잠금 파일 정리 (이전 세션이 비정상 종료된 경우)
  const lockFiles = ['SingletonLock', 'SingletonSocket', 'SingletonCookie'];
  for (const lockFile of lockFiles) {
    const lockPath = path.join(userDataDir, lockFile);
    if (fs.existsSync(lockPath)) {
      try {
        fs.unlinkSync(lockPath);
        console.log(`Chrome 잠금 파일 제거: ${lockFile}`);
      } catch (e) {
        // 무시
      }
    }
  }

  let browser;
  try {
    browser = await puppeteer.launch(browserOptions);

    const pages = await browser.pages();
    const page = pages.length > 0 ? pages[0] : await browser.newPage();

    // 캡차 회피 위장 주입 (레퍼런스 stealth.js 실측 방침)
    // - navigator.webdriver는 절대 건드리지 않는다: defineProperty로 덮으면 속성이 "존재"하게 되어
    //   오히려 자동화로 감지된다. --enable-automation을 뺐으므로 이미 undefined/false 상태다.
    // - window.chrome 보강 + navigator.languages(ko-KR)만 document-start에 주입.
    //   (WebGL 벤더 스푸프는 headful 실제 GPU를 가짜로 덮어 역효과이므로 제외)
    try {
      await page.evaluateOnNewDocument(() => {
        const chromeObj = window.chrome || {};
        window.chrome = {
          ...chromeObj,
          runtime: chromeObj.runtime || {},
          app: chromeObj.app || { isInstalled: false, InstallState: {}, RunningState: {} },
          csi: chromeObj.csi || function () { return {}; },
          loadTimes: chromeObj.loadTimes || function () { return {}; },
        };
        Object.defineProperty(navigator, 'languages', {
          get: () => ['ko-KR', 'ko', 'en-US', 'en'],
          configurable: true,
        });
      });
      await page.setExtraHTTPHeaders({ 'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7' });
    } catch (setupError) {
      console.log('페이지 설정 중 오류:', setupError.message);
    }

    let isLoggedIn = false;

    // 1. 저장된 쿠키로 로그인 시도
    const cookiesLoaded = await loadLoginData(page, userId);
    if (cookiesLoaded) {
      isLoggedIn = await checkLoginStatus(page);
      if (isLoggedIn) {
        console.log("저장된 쿠키로 로그인 성공");
        await browser.close();

        // Space ID/Blog ID가 없으면 axios로 추출
        const cookieFilePath = getCookieFilePath(userId);
        if (fs.existsSync(cookieFilePath)) {
          const loginData = JSON.parse(fs.readFileSync(cookieFilePath, 'utf8'));
          if (!loginData.spaceId || !loginData.blogId) {
            if (!loginData.spaceId) {
              loginData.spaceId = await extractSpaceId(loginData.cookies);
            }
            if (!loginData.blogId) {
              loginData.blogId = await extractBlogId(loginData.cookies);
            }
            fs.writeFileSync(cookieFilePath, JSON.stringify(loginData, null, 2));
          }
        }
        return true;
      }
    }

    // 2. 새로운 로그인 수행
    if (!isLoggedIn) {
      isLoggedIn = await performLogin(page, userId, userPw);
    }

    await browser.close();

    return isLoggedIn;

  } catch (error) {
    console.error("로그인 모듈 에러:", error);

    if (browser && browser.isConnected()) {
      try {
        await browser.close();
      } catch (closeError) {
        console.error('브라우저 종료 중 오류:', closeError.message);
      }
    }

    return false;
  }
}

module.exports = {
  login,
  loadLoginData,
  saveLoginData,
  checkLoginStatus,
  performLogin, // 매핑 테스트(tests/login-module.test.js)용 노출 — 시그니처 불변
  getCookieFilePath,
  createTempProfilePath,
  extractBlogId,
  extractSpaceId // 매핑 테스트(tests/extract-space-id.test.js)용 노출 — 시그니처 불변
};