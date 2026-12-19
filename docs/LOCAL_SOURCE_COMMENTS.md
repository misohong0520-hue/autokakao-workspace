# 작업 폴더 주석 원문

실행 코드를 유지하면서 작업 폴더의 설명 주석을 옮긴 기록입니다. 위치가 일치하는 주석은 소스 파일에 반영했습니다. 같은 주석이 이미 있으면 중복해서 추가하지 않았습니다.

아래는 GitHub와 작업 폴더의 코드 버전이 달라 같은 위치에 붙일 수 없거나, 대응하는 파일이 없는 주석입니다. 파일 경로와 작업 폴더의 줄 번호를 붙여 원문 그대로 보관합니다. 줄바꿈은 LF로 통일했습니다. 코드와 관계가 없는 위치에 임의로 붙이지 않았습니다.

원문에 있는 과거 설정명과 표현도 인용문에서는 유지했습니다. 현재 사용 설정은 README와 실제 소스 코드를 기준으로 확인합니다.

암호화 키 추출과 암호 보호 해제에 관한 구체적 설명은 이 반영 범위에서 제외했습니다.

## 위치가 달라 별도 보관한 주석

### brandconnect/.env.example · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
# 일반 브라우저에서 직접 로그인한 뒤 NID_AUT, NID_SES 쿠키의 Value만 입력합니다.
~~~~

### brandconnect/.env.example · 2행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
# 이 파일을 .env로 복사해 사용하세요. 실제 값은 채팅·Git·로그에 남기지 않습니다.
~~~~

### brandconnect/.env.example · 5행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
# 활성 스페이스가 하나면 자동 조회합니다. 여러 개면 사용할 스페이스 ID를 지정합니다.
~~~~

### brandconnect/.env.example · 7행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
# 핫딜 worker는 USER_ID·USER_PW를 사용하거나 브라우저 로그인을 실행하지 않습니다.
~~~~

### mission/.env.example · 3행

GitHub의 대응 위치가 달라 원문을 별도로 보관합니다.

~~~~text
# AWS 체험용 서버에서만 mentor로 설정합니다. 클라이언트는 deploy/build.mjs로 빌드합니다.
~~~~

### mission/deploy/build.mjs · 68행

GitHub의 대응 위치가 달라 원문을 별도로 보관합니다.

~~~~text
// The browser can compare a local ZIP with this exact release without uploading it.
~~~~

### mission/deploy/feedback.ps1 · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
# 조회 대상과 SSH 키 경로는 로컬 PC에서 지정한다.
~~~~

### mission/test/browser.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Local acceptance test for the original Next.js UI. Never calls Kakao or submits a card.
~~~~

### mission/test/browser.mjs · 32행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Only exercise member features. Do not load chat history, room names or native account details.
~~~~

### mission/test/logout.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// PowerShell (mission 폴더)  $env:AWS_WORKSPACE_QA="yes"; node test/logout.mjs
~~~~

### mission/test/pc-installer-browser.mjs · 75행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Same exact size and a single altered byte. The hash must reject the file.
~~~~

### mission/test/production.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Opt-in deployed UI regression. Only synthetic accounts and test workspace actions.
~~~~

### mission/test/production.mjs · 2행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// No third-party windows or real Kakao accounts are used by this script.
~~~~

### scripts/briefing/calendar.ts · 8행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Ignore windows present on the first observation. A new unique window triggers one edition.
~~~~

### scripts/build-mac-installer.mjs · 67행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Keep the supplied distribution intact. The app copy adds a strict recipient check
~~~~

### scripts/build-mac-installer.mjs · 68행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// because the original also matches substrings in the last message preview.
~~~~

### scripts/build-mac-installer.mjs · 94행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// A native Cocoa app remains the responsible process for macOS privacy permissions.
~~~~

### scripts/build-mac-installer.mjs · 95행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Platypus' BSD-licensed ScriptExec is a script host, not its GUI builder or updater.
~~~~

### scripts/build-mac-installer.mjs · 130행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Sign only after the last write. Keep Node's upstream signature and entitlements.
~~~~

### scripts/build-mac-installer.mjs · 144행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Build a Unix-mode ZIP even on Windows: Finder must retain the executable bits.
~~~~

### scripts/build-mac-installer.mjs · 174행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// The authenticated API serves this file. Never copy it into the static web root.
~~~~

### scripts/mac/briefing.ts · 41행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Read the Mac schema through TTJ sql. Deleted messages must never enter the model input.
~~~~

### scripts/mac/briefing.ts · 92행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// TTJ's window index changes when other windows close. Only track the transition
~~~~

### scripts/mac/briefing.ts · 93행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// from absent to present for the configured source.
~~~~

### scripts/mac/desktop.mjs · 5행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// The hosted page can request a local window, never a TTJ verb or a saved result.
~~~~

### scripts/mac/desktop.mjs · 14행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Legacy web clients load rooms on login. Open the authenticated local page
~~~~

### scripts/mac/desktop.mjs · 15행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// without relaying the room list, even on old web deployments.
~~~~

### scripts/mac/engine.mjs · 30행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Engine errors may include chat text or tokens. Expose only a known error code.
~~~~

### scripts/mac/engine.mjs · 96행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Persistent marker is written before any UI write. Even a crash cannot replay a send.
~~~~

### scripts/mac/main.mjs · 32행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Use Finder's ordinary drag installation so macOS retains the user's approval
~~~~

### scripts/mac/main.mjs · 33행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// and does not register a transient App Translocation path as a login item.
~~~~

### scripts/mac/main.mjs · 70행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// launchd loads this per-user agent on the next login. The current app is already running.
~~~~

### scripts/mac/main.mjs · 164행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Recheck the actual local account before persisting an approved binding.
~~~~

### scripts/mac/main.mjs · 183행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Finder can open settings even while the background native host is already running.
~~~~

### scripts/mac/settings.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Preserve existing OpenKakao settings. Never disable its recipient or device-owner checks.
~~~~

### scripts/mac/setup.html · 3행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
<!--startup-notices-->
~~~~

### scripts/mac/startup.mjs · 14행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// No exception strings, URLs, tokens, usernames or filesystem paths in diagnostics.
~~~~

### scripts/mac/startup.mjs · 36행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Launch Services accepting an open request does not guarantee a page loaded.
~~~~

### scripts/prepare-ttj-dual.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Test-only bundle. Never copy a user's home, Mac registration, Kakao data or web service config.
~~~~

### scripts/test-mac-installer.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Cross-platform integration check: the actual packaged TTJ command handlers query
~~~~

### scripts/test-mac-installer.mjs · 2행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// a synthetic fixture, with only the OS-specific DB opener and UI state replaced.
~~~~

### scripts/test-mac-installer.mjs · 16행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Windows locks a native module until the process exits. Clean up from its parent.
~~~~

### scripts/test-mac-launch-fixture.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Node preload for a disposable, extracted installer. No real OS actions/TTJ requests.
~~~~

### scripts/test-mac-launch-fixture.mjs · 67행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Run the packaged session restore path with only OS, local account presence
~~~~

### scripts/test-mac-launch-fixture.mjs · 68행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// and the remote service simulated. No real account, launchd or network calls.
~~~~

### scripts/test-ttj-dual-fixture.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Use one fork per slot. TTJ's CLI writes to stdout and loads one DB opener per process.
~~~~

### scripts/test-ttj-dual-fixture.mjs · 12행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Deliberately reuse the same chat IDs, log IDs, day and source/destination titles
~~~~

### scripts/test-ttj-dual-fixture.mjs · 13행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// in each process. Looking them up without the owner must fail a proof check.
~~~~

### scripts/test-ttj-dual-fixture.mjs · 79행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Exercise live briefing selection, deletion filtering and account-scoped persistence.
~~~~

### scripts/test-ttj-dual-fixture.mjs · 80행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Only composition is synthetic here. No Codex, image fetch, publishing or UI input.
~~~~

### scripts/test-ttj-dual.mjs · 1행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Test harness only. The hub and both users run on the same host via loopback.
~~~~

### scripts/test-ttj-dual.mjs · 2행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// No arbitrary agent commands, no application cookies and no live KakaoTalk access.
~~~~

### scripts/test-ttj-dual.mjs · 82행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Channel is derived only from the authenticated identity. Do not use a
~~~~

### scripts/test-ttj-dual.mjs · 83행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// client-supplied room, user name or account, even for test messages.
~~~~

### scripts/test-ttj-dual.mjs · 144행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// Submit the same correlation number on both accounts, with no serial waits.
~~~~

### frontend/app/page.tsx · 1065행

GitHub의 대응 위치가 달라 원문을 별도로 보관합니다.

~~~~text
// Never mount the legacy room list while discovering a Mac. Older Mac
~~~~

### frontend/app/page.tsx · 1066행

GitHub의 대응 위치가 달라 원문을 별도로 보관합니다.

~~~~text
// clients treat that request as an instruction to open another window.
~~~~

### scripts/sync-rooms.ts · 9행

GitHub에 대응하는 소스 파일이 없어 실행 코드를 추가하는 대신 주석 원문을 보관합니다.

~~~~text
// 현재 로그인 계정의 로컬 방을 읽어 PostgreSQL에 반영한다. 과거 기록을 삭제하지 않는 upsert 방식이다.
~~~~

## 대조 결과

| 작업 폴더 파일 | 기존 반영 | 소스에 추가 | 별도 보관 |
| --- | ---: | ---: | ---: |
| backend/src/brandconnect/card-approval.ts | 1 | 0 | 0 |
| backend/src/brandconnect/card-renderer.ts | 5 | 0 | 0 |
| backend/src/brandconnect/card.ts | 3 | 0 | 0 |
| backend/src/brandconnect/client.ts | 1 | 0 | 0 |
| backend/src/brandconnect/collection.ts | 5 | 0 | 0 |
| backend/src/brandconnect/delivery.ts | 1 | 0 | 0 |
| backend/src/brandconnect/domain.ts | 8 | 0 | 0 |
| backend/src/brandconnect/publishing.ts | 5 | 0 | 0 |
| backend/src/brandconnect/recovery.ts | 2 | 0 | 0 |
| backend/src/brandconnect/registry.ts | 1 | 0 | 0 |
| backend/src/brandconnect/routes.ts | 1 | 0 | 0 |
| backend/src/brandconnect/selection.ts | 1 | 0 | 0 |
| backend/src/brandconnect/store.ts | 2 | 0 | 0 |
| backend/src/brandconnect/verification.ts | 3 | 0 | 0 |
| backend/src/kakao/commands.ts | 3 | 0 | 0 |
| brandconnect/.env.example | 0 | 0 | 4 |
| brandconnect/crawl.js | 19 | 0 | 0 |
| brandconnect/lib/account-protection-module.js | 48 | 0 | 0 |
| brandconnect/lib/cookie-session.cjs | 2 | 0 | 0 |
| brandconnect/lib/login-module.js | 87 | 0 | 0 |
| brandconnect/lib/purchase-proof.cjs | 3 | 0 | 0 |
| brandconnect/worker.cjs | 2 | 0 | 0 |
| frontend/app/checkout/page.tsx | 1 | 0 | 0 |
| frontend/components/account-forms.tsx | 1 | 0 | 0 |
| frontend/components/brandconnect/product-card.css | 1 | 0 | 0 |
| frontend/components/brandconnect/product-card.tsx | 2 | 0 | 0 |
| frontend/components/draft-assistant.tsx | 1 | 0 | 0 |
| frontend/components/membership.tsx | 1 | 0 | 0 |
| frontend/components/pc-connection.tsx | 4 | 0 | 0 |
| mission/.env.example | 0 | 6 | 1 |
| mission/auth-social.mjs | 2 | 0 | 0 |
| mission/deploy/build.mjs | 1 | 0 | 1 |
| mission/deploy/feedback.ps1 | 0 | 0 | 1 |
| mission/feedback.mjs | 1 | 0 | 0 |
| mission/mac-installer.mjs | 1 | 0 | 0 |
| mission/payments.mjs | 2 | 0 | 0 |
| mission/pc-relay.mjs | 1 | 0 | 0 |
| mission/pc-setup.mjs | 1 | 0 | 0 |
| mission/server.mjs | 3 | 0 | 0 |
| mission/test/browser.mjs | 0 | 0 | 2 |
| mission/test/cards.test.mjs | 1 | 0 | 0 |
| mission/test/logout.mjs | 0 | 0 | 1 |
| mission/test/mission.test.mjs | 2 | 0 | 0 |
| mission/test/pc-installer-browser.mjs | 0 | 0 | 1 |
| mission/test/production.mjs | 0 | 0 | 2 |
| mission/test/social.test.mjs | 1 | 0 | 0 |
| mission/test/workspace.test.mjs | 2 | 0 | 0 |
| mission/vertex.mjs | 1 | 0 | 0 |
| mission/workspace-cards.mjs | 3 | 0 | 0 |
| mission/workspace-store.mjs | 3 | 0 | 0 |
| mission/workspace.mjs | 1 | 0 | 0 |
| prisma/migrations/20261207013000_brandconnect_hotdeals/migration.sql | 41 | 0 | 0 |
| prisma/migrations/20261207014000_brandconnect_active_slots/migration.sql | 1 | 0 | 0 |
| scripts/brandconnect/card-format.ts | 1 | 0 | 0 |
| scripts/brandconnect/card-sample.ts | 3 | 0 | 0 |
| scripts/brandconnect/main.ts | 1 | 0 | 0 |
| scripts/brandconnect/startup.ps1 | 1 | 0 | 0 |
| scripts/briefing/calendar.ts | 0 | 0 | 1 |
| scripts/build-mac-installer.mjs | 0 | 0 | 7 |
| scripts/build-pc-installer.mjs | 3 | 0 | 0 |
| scripts/installer/Installer.cs | 1 | 0 | 0 |
| scripts/installer/Launcher.cs | 1 | 0 | 0 |
| scripts/mac/briefing.ts | 0 | 0 | 3 |
| scripts/mac/desktop.mjs | 0 | 0 | 3 |
| scripts/mac/engine.mjs | 0 | 0 | 2 |
| scripts/mac/main.mjs | 0 | 0 | 5 |
| scripts/mac/settings.mjs | 0 | 0 | 1 |
| scripts/mac/setup.html | 0 | 0 | 1 |
| scripts/mac/startup.mjs | 0 | 0 | 2 |
| scripts/pc-agent.mjs | 2 | 0 | 0 |
| scripts/pc-setup.mjs | 1 | 0 | 0 |
| scripts/prepare-ttj-dual.mjs | 0 | 0 | 1 |
| scripts/test-mac-installer.mjs | 0 | 0 | 3 |
| scripts/test-mac-launch-fixture.mjs | 0 | 0 | 3 |
| scripts/test-ttj-dual-fixture.mjs | 0 | 0 | 5 |
| scripts/test-ttj-dual.mjs | 0 | 0 | 5 |
| shared/brandconnect-card.ts | 1 | 0 | 0 |
| shared/pc-path.mjs | 1 | 0 | 0 |
| backend/native/BackgroundInput.cs | 9 | 0 | 0 |
| backend/native/Bridge.cs | 2 | 19 | 0 |
| backend/native/WindowsInterop.cs | 7 | 0 | 0 |
| backend/src/index.ts | 2 | 0 | 0 |
| backend/src/jobs.ts | 3 | 0 | 0 |
| backend/src/kakao/engine.ts | 1 | 0 | 0 |
| backend/src/kakao/native.ts | 3 | 0 | 0 |
| backend/src/server.ts | 9 | 0 | 0 |
| frontend/app/page.tsx | 3 | 0 | 2 |
| frontend/app/providers.tsx | 1 | 0 | 0 |
| frontend/components/send-panel.tsx | 4 | 0 | 0 |
| frontend/hooks/use-workspace.ts | 2 | 0 | 0 |
| frontend/lib/api.ts | 3 | 0 | 0 |
| prisma/migrations/20261206210000_card_briefing/migration.sql | 9 | 0 | 0 |
| prisma/migrations/20261206230000_remove_abandoned_card_path/migration.sql | 7 | 0 | 0 |
| prisma/migrations/20261207000100_skill_briefing/migration.sql | 7 | 0 | 0 |
| prisma/schema.prisma | 5 | 0 | 0 |
| scripts/briefing/cards.ts | 3 | 0 | 0 |
| scripts/briefing/codex.ts | 2 | 0 | 0 |
| scripts/briefing/main.ts | 2 | 0 | 0 |
| scripts/briefing/photos.ts | 1 | 0 | 0 |
| scripts/briefing/publishing.ts | 5 | 0 | 0 |
| scripts/briefing/skill.ts | 5 | 0 | 0 |
| scripts/briefing/startup.ps1 | 1 | 0 | 0 |
| scripts/briefing/store.ts | 2 | 0 | 0 |
| scripts/briefing/workflow.ts | 5 | 0 | 0 |
| scripts/sync-rooms.ts | 0 | 0 | 1 |
