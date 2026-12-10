# TeamAI

[English](README.md) · **한국어** · [日本語](README.ja.md) · [中文](README.zh-CN.md) · [Español](README.es.md)

TeamAI는 **Claude Code**, 공식 **Codex CLI**, 공식 **Grok CLI**를 위한 로컬 다중 계정 릴레이입니다. 제공자별로 별도의 계정 풀을 유지하며, 선택된 구독 계정을 쓸 수 없거나 할당량이 소진되면 다른 계정으로 요청을 재시도합니다.

![TeamAI 대시보드](docs/dashboard.png)

<sub>위 대시보드는 <code>teamai capture --redact full</code>로 만든 실제 캡처입니다 — 실제 할당량과 활동 로그이며 계정 주소는 없습니다.</sub>

> TeamAI는 독립적인 오픈소스 프로젝트입니다. Anthropic, OpenAI, xAI, 그리고 이와 무관한 teamai.com 서비스와 아무런 관련이 없습니다.

## 요구 사항

- Node.js 20 이상
- macOS, Linux 또는 Windows
- `claude` 및/또는 `codex` 별도 설치
- 본인 소유의 Claude Pro/Max/Ultra, ChatGPT Codex 또는 SuperGrok 구독 계정

## 설치

```bash
git clone https://github.com/soulduse/team-ai.git
cd team-ai
./scripts/install.sh
```

`install.sh`는 의존성 설치, 빌드, `teamai`/`tai`/`tac`/`tax` 명령 링크를 수행하고 셸 블록 추가 여부를 묻습니다. 멱등적이므로 업그레이드할 때 다시 실행하면 됩니다. 셸 블록을 건너뛰려면 `--no-shell`, 실제 변경 없이 계획만 보려면 `--dry-run`을 씁니다.

수동으로 하려면:

```bash
npm install
npm run build          # 필수: dist/는 저장소에 포함되지 않습니다
npm link
```

Windows에서는 `install.sh`에 bash 셸이 필요하므로 위 수동 절차를 쓰세요. `npm link`가 `cmd.exe`·PowerShell용 `teamai`/`tai`/`tac`/`tax` 명령을 만들고, 실행기는 npm으로 설치된 `claude.cmd`/`codex.cmd`를 모든 인자를 `cmd.exe`용으로 escape해 실행합니다. 아래 셸 설정과 로그인 항목 절은 macOS·Linux용입니다.

AI 에이전트로 설치를 자동화하시나요? [AGENTS.md](AGENTS.md)에 같은 절차가 검증 단계와 실패 분기를 갖춘 결정적 명령으로 정리돼 있습니다.

## 빠른 시작

```bash
teamai login
tai
```

`login`은 `[1] Claude`, `[2] Codex`, `[3] Grok` 중 무엇을 추가할지 묻습니다. 계정을 더 넣으려면 반복 실행하세요. `tai`는 짧은 세션 명령이며 `teamai start`와 동일합니다 — 로컬 릴레이를 띄우고 대시보드를 엽니다. TUI에서 `1`을 누르면 Claude Code가, `2`를 누르면 Codex가, `3`을 누르면 Grok이 실행됩니다. 클라이언트를 종료하면 대시보드로 돌아옵니다.

특정 제공자로 바로 세션을 시작하려면 전용 런처를 씁니다. 필요하면 릴레이를 자동으로 띄우고, 뒤에 붙인 인자를 모두 공식 클라이언트에 그대로 전달합니다.

```bash
tac                   # TeamAI 계정 풀을 통한 Claude Code
tac --resume          # teamai claude --resume 와 동일
tax                   # TeamAI 계정 풀을 통한 Codex
tax resume            # teamai codex resume 와 동일
tag                   # TeamAI 계정 풀을 통한 Grok CLI
teamai claude         # tac의 긴 형태
teamai codex          # tax의 긴 형태
teamai grok           # tag의 긴 형태
teamai session        # [1] Claude / [2] Codex / [3] Grok 대화식 선택
```

이름은 기존 TeamClaude의 `tc` 셸 함수를 덮어쓰지 않도록 의도적으로 피했습니다. `tc`는 계속 TeamClaude를, `tac`과 `tax`는 TeamAI를 가리킵니다.

## 셸 설정

```bash
./scripts/install-shell.sh            # ~/.zshrc에 마커로 감싼 블록 추가
./scripts/install-shell.sh --dry-run  # diff만 출력, 파일은 쓰지 않음
./scripts/install-shell.sh --uninstall
```

풀을 경유하는 `cl`(Claude Code)과 `co`(Codex), 그리고 `tai`, `tais`, LaunchAgent용 `taistart`/`tairestart`/`taistop`을 정의하고, 전역으로 고정된 `ANTHROPIC_BASE_URL`을 해제합니다 — TeamAI는 세션마다 자체 포트를 가리키므로, 남아 있는 전역 값은 이미 죽었을 수도 있는 프록시로 트래픽을 보낼 뿐입니다. 블록은 마커로 구분되어 제자리에서 다시 쓰이므로, 재실행하면 덧붙지 않고 갱신됩니다. 쓸 때마다 타임스탬프가 붙은 백업이 남고, 설치/제거를 반복해도 파일이 바이트 단위로 복원됩니다.

수퍼바이저는 선택 사항입니다. `cl`, `co`, `tai`, `teamai run` 모두 아무것도 리스닝하고 있지 않으면 스스로 릴레이를 띄우므로, LaunchAgent가 내려갔거나 실패했거나 애초에 설치되지 않았어도 계속 동작합니다. 죽은 프로세스가 남긴 오래된 `server.json`은 무시하고 교체합니다. 기동이 실패하면 "did not start"라는 맨 문장 대신 서버가 알려준 이유(포트 사용 중, 읽을 수 없는 자격증명 파일 등)를 보고하며, 전체 출력은 `~/.config/teamai/server-start.log`에 남습니다.

### 릴레이를 로그인 항목으로 실행하기

선택 사항입니다. 위에서 설치된 `taistart`/`tairestart`/`taistop` 별칭은 `com.teamai.proxy` 라벨의 LaunchAgent를 제어하므로, 라벨을 정확히 그대로 써야 합니다.

```xml
<!-- ~/Library/LaunchAgents/com.teamai.proxy.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>          <string>com.teamai.proxy</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/ABSOLUTE/PATH/TO/team-ai/dist/src/cli.js</string>
    <string>server</string>
  </array>
  <key>RunAtLoad</key>      <true/>
  <key>KeepAlive</key>      <true/>
  <key>StandardErrorPath</key> <string>/tmp/teamai.err.log</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.teamai.proxy.plist
```

Node 경로는 `command -v node`로 확인한 실제 경로를 넣으세요. LaunchAgent는 셸의 PATH를 물려받지 않습니다.

## 계정

Codex는 평소의 브라우저 로그인 절차를 그대로 씁니다. TeamAI는 ChatGPT의 선택적 기기 코드(device-code) 인증 설정을 켜둘 것을 요구하지 않습니다.

Claude 로그인은 기본 브라우저로 인증 페이지를 엽니다(macOS `open`, Linux `xdg-open`, Windows `rundll32`). URL은 항상 함께 출력되므로, 브라우저를 열 수 없는 헤드리스 서버에서도 로그인이 멈추지 않습니다 — 아무 기기에서 그 URL을 열어 마치면 됩니다.

자격증명 가져오기는 선택 사항이며, 내보내기 가능한 자격증명 파일이 있을 때만 동작합니다.

```bash
# 기존 TeamClaude 설정에서 모든 계정 가져오기
teamai import claude --from ~/.config/teamclaude.json

# Codex CLI의 현재 파일 기반 로그인 가져오기 (존재할 경우)
teamai import codex
```

최근 버전의 Claude Code는 자격증명을 `~/.claude/.credentials.json` 대신 macOS 키체인에 저장할 수 있습니다. 그 경우에는 `teamai login`을 쓰세요. `import`는 원본 TeamClaude·Claude Code·Codex 파일을 절대 수정하지 않습니다. TeamAI는 릴레이 세션용으로 격리된 Codex 홈을 따로 유지하므로 사용자의 원래 `~/.codex`는 그대로 남습니다.

**Grok.** `teamai login grok`은 일회용 `GROK_HOME`에서 `grok login`을 실행하므로, 계정마다 별도의 로그인을 갖게 되고 사용자의 `~/.grok` 세션은 교체되지도 공유되지도 않습니다. 풀에 넣을 수 있는 것은 xAI 자체 로그인(`auth.x.ai`)뿐이며, API 키나 회사 SSO 로그인은 넣을 수 없습니다. `teamai import grok`은 `~/.grok/auth.json`을 수정하지 않고 읽지만, 가져온 계정은 사용자의 `grok`과 리프레시 토큰 하나를 공유하게 됩니다. 먼저 갱신하는 쪽이 다른 쪽을 로그아웃시킬 수 있으므로, 직접도 쓰는 계정은 `login`으로 추가하는 편이 좋습니다. 릴레이 세션(`tag`)은 `$TEAMAI_HOME/grok-home`에서 릴레이의 클라이언트 토큰을 API 키로 삼아 실행됩니다 — `config.toml`은 복사되고 `skills`·`installed-plugins`·`hooks`는 링크되지만 로그인 정보는 넘어가지 않습니다 — 따라서 모든 모델 요청은 릴레이에 도달하고, 릴레이가 풀의 계정으로 전달합니다. Grok의 주간 한도는 `/usage` 화면이 쓰는 것과 같은 엔드포인트에서 읽으며, 할당량을 소모하지 않습니다.

## 운영

```bash
teamai status                                  # 서버 상태 + 계정 표 + 최근 알림
teamai accounts [claude|codex]                 # 계정 표만
teamai start                                   # 릴레이 기동 후 대시보드
teamai stop                                    # 릴레이 중지
teamai restart                                 # 중지 후 재기동, 대시보드
teamai server                                  # 릴레이를 포그라운드로 실행
teamai tui                                     # 대시보드만 (자동 기동 없음)
teamai disable codex user@example.com
teamai enable codex user@example.com
teamai priority claude user@example.com 1      # 또는: auto
teamai fable-only claude user@example.com on  # 또는: off
teamai capture [--redact partial|full|none] [--out DIR]   # 대시보드를 .txt + .png로 저장 (TTY 불필요)
teamai usage [--json] [--redact partial|full|none]       # 계정·창별 사용량을 표 또는 JSON으로
```

계정은 남은 할당량이 많은 순(적게 쓴 순)으로 정렬되며, 대시보드와 풀의 실제 선택 로직이 같은 순서를 씁니다 — 맨 윗줄이 다음 요청이 나갈 계정입니다. Claude는 전체 주간 창이 아니라 모델별 주간(Fable) 창으로 판정하는데, 최상위 모델을 먼저 거절하는 것이 실제로 그 창이기 때문입니다. 모든 계정이 소진되면 전부 동점이 되고, 그때는 가장 먼저 풀리는 순으로 넘어갑니다 — 오늘 아무도 요청을 처리할 수 없는 상황에서는 리셋까지 남은 시간만이 계정을 구분하는 유일한 기준입니다(Claude는 Fable 창, Codex는 주간 창 기준). 측정되지 않은 계정은 맨 뒤로 갑니다(알 수 없음은 비어 있음과 다릅니다). 고정된 우선순위는 여전히 우선하며, `c`로 설정된 순서로 되돌릴 수 있습니다.

**모델 인식 라우팅.** 모델별 주간 창을 소비하는 것은 최상위 모델(Claude의 Fable 등급)뿐이므로, 그것이 필요 없는 요청 — Opus, Sonnet, Haiku — 은 Fable 예산이 아직 남은 계정을 피해 Fable 창을 이미 다 쓴 계정(`fableReserveThreshold` 이상)으로 보내고, 그 그룹 안에서는 전체 주간 창 기준으로 정렬합니다. 이렇게 하면 계정마다 귀한 Fable 예산을 정말 필요한 요청에 남겨 두면서, 그렇지 않으면 놀고 있을 주간 여유분을 활용하게 됩니다. 소진된 계정이 하나도 비어 있지 않으면 실패하는 대신 예약된 계정으로 되돌아갑니다. Fable 요청은 그대로 적게 쓴 순을 따르며, `fableReserveThreshold`를 `1`로 두면 이 분리를 끕니다.

Fable 등급 429(`7d_oi`는 거절됐지만 공유 `7d` 창은 아직 허용된 경우)는 계정 전체가 아니라 그 계정의 Fable 창만 벤치합니다 — 최상위 모델만 소비하는 예산 때문에 계정 전체를 최대 일주일 놀리는 대신, 다른 모델은 그 계정에서 계속 처리됩니다. 공유 창을 거절하는 429는 평소대로 계정 전체를 벤치합니다.

**Fable 전용 계정.** 기본값은 모든 계정에서 꺼져 있습니다. `teamai fable-only claude <계정> on`으로 Claude 계정 하나를 Fable 전용으로 만듭니다. 그 계정의 모델별 주간(Fable) 창에 예산이 남아 있는 동안에는 모든 Fable 요청이 다른 어느 계정보다(고정 우선순위보다도) 먼저 그 계정으로 가고, 다른 모델(Opus, Sonnet, Haiku) 요청은 보내지 않습니다(릴레이 자체의 백그라운드 할당량 측정만 예외). Fable 한도는 주간 한도의 최대 절반이라, 그 창을 다 쓰면 계정의 남은 주간 여유가 놀게 됩니다. 그래서 그때부터는 Fable이 다른 계정으로 넘어가고, Fable 전용 계정은 다른 모델을 일반 계정처럼 처리합니다. 예약 중인 동안 대시보드 상태는 `fable`로 표시됩니다. 실행 중인 릴레이는 대시보드의 `R`이나 `teamai restart`로 변경을 반영합니다.

**한도 리셋 티켓.** Claude가 계정에 한도 리셋 티켓을 줄 때가 있습니다. `resets` 열과 `teamai accounts`가 계정마다 가진 수를 보여줍니다: `R<n>`은 주간 한도 전체, `F<n>`은 Fable 창만 리셋합니다. 릴레이가 이미 보내는 사용량 요청(`?cedar_ember=1`)에서 읽으며, TeamAI는 표시만 하고 티켓을 쓰지 않습니다 — 사용은 Claude에서 직접 하세요. 이 열은 티켓을 가진 계정이 있고 행이 터미널 폭 안에 들어갈 때만 나타납니다. 하루 넘게 다시 읽지 못한 수는 이미 썼을 수 있어 흐리게 표시합니다(`teamai accounts`에서는 `, stale`). 어떤 계정에서 티켓 요청만 거부되고 일반 요청은 되면, 그 계정은 일반 방식으로 할당량만 읽고 6시간 동안 티켓을 다시 묻지 않습니다.

전체 화면 TUI는 Claude와 Codex 계정을 그룹으로 묶고, 사용량이 바뀌어도 현재 선택된 계정을 고정해 둡니다. Claude 행은 `7d overall`과 모델 범위의 `7d Fable` 창을 각각 보여주고(Claude가 2026년 11월 5시간 세션 한도를 주간 한도로 통합했기 때문에, `5h session` 열은 없습니다. 응답 헤더에 5시간 창이 남아 있으면 라우팅은 계속 그 값을 읽습니다), Codex 행은 주/부 창을 해당 계정이 실제로 보고한 기간을 제목으로 달아(`1w limit`) 보여주며, Grok 행은 요금제의 주간 한도(`/usage` 화면에 표시되는 수치)를 보여줍니다. 할당량은 공식 클라이언트 응답에서 학습하며 재시작해도 유지됩니다.

푸터는 TeamClaude와 동일한 계정 워크플로를 제공합니다 — Claude/Codex/Grok 실행, 선택, 전환, 활성/비활성, 순서, 삭제, 추가/로그인, 재측정(`R`), 종료. `switch`는 선택한 계정을 해당 제공자 풀의 맨 앞에 고정합니다. 순서 모드에서는 순위를 지정하거나 계정을 자동 스케줄링으로 되돌릴 수 있습니다. Claude 프로필을 갱신하면 요금제 등급(`Ultra`(구 Max 20x), `Max 5x`, `Pro` — TeamAI가 모르는 등급은 `OAuth`가 아니라 보고된 이름 그대로)과 `past_due` 같은 비정상 구독 상태가 빨간색으로 표시됩니다. 구독이 연체된 계정(`past_due`, `unpaid`)은 가장 나중에 씁니다. 업스트림이 세션 도중 끊을 수 있으므로, 계속 사용은 하되 정상 계정이 요청을 받을 수 없을 때만 씁니다. Grok 토큰은 요금제를 숫자로만 담고 있어 `7`은 `Super`, 그 밖의 값은 `tier N`으로 표시하며, 이 숫자는 토큰 발급 시점에 고정되므로 요금제 변경은 다음 토큰 갱신 후에 반영됩니다.

`v`는 표시 설정 메뉴를 엽니다. 계정 섹션(Claude, Codex, Grok)과 Gemini 사용량 섹션, 게이지(Claude 7d overall·7d Fable·리셋 티켓, Codex 첫째·둘째 한도, Grok 주간 한도), plan·state·order·갱신일·측정 시각 열, Activity 로그를 Space나 Enter로 끄고 켤 수 있습니다. 선택은 `config.json`의 `display.hidden`에 저장되어 재시작 후와 `teamai capture`에도 유지되며, 화면 표시만 바꾸고 라우팅에는 영향이 없습니다. 숨긴 섹션에는 커서가 가지 않습니다. 푸터에서는 `s`(맨 앞 고정)를 `pin`, `d`를 `del`로 줄여 표시하며, 힌트가 터미널 너비보다 넓으면 덜 필요한 것부터(`↑↓ move`가 먼저) 빼고 종료와 실행 키는 항상 남깁니다.

`p`는 대시보드를 캡처해 저장하고, `teamai capture`는 터미널 없이 스크립트나 에이전트에서 같은 일을 합니다. 캡처는 `~/.config/teamai/captures/`(또는 `--out DIR`) 아래 파일 한 쌍으로 남습니다 — 색상을 그대로 담은 텍스트 프레임과, 내장 비트맵 폰트로 그린 같은 프레임의 PNG. Node 외에 필요한 것이 없습니다. 계정 주소는 프레임을 그리기 전에 마스킹되므로 계정 열·푸터·활동 로그 어디에도 남지 않습니다. 기본은 `de•••••••••w@gm•••.com` 형태의 부분 마스킹이고, `--redact full`은 `account #N`으로 바꾸며, `--redact none`은 혼자 볼 캡처를 위해 주소를 그대로 둡니다. 대시보드에서 `p`는 기본 마스킹으로, `P`(shift)는 `account #N`으로 캡처하며, 둘 다 저장에 더해 파일 관리자에서 그 PNG를 선택한 채로 열고 이미지를 클립보드에 복사합니다 — macOS는 바로 되고, Linux는 `xdg-open`과 `wl-copy` 또는 `xclip`이 있을 때 되며, Windows에서는 파일만 저장되고 두 동작은 하지 않습니다. 어느 것이 실제로 됐는지는 푸터에 표시됩니다. 이 README 상단의 이미지도 그렇게 만든 캡처입니다.

`R`은 전체 계정의 할당량을 다시 측정합니다. 할당량은 별도 엔드포인트를 폴링해서 얻는 것이 아니라 업스트림이 돌려주는 rate-limit 헤더에서 학습하므로, 트래픽을 한 번도 처리하지 않은 계정은 무언가 측정하기 전까지 `-`로 표시됩니다. `R`은 이미 수용된 것으로 확인된 요청 형태를 유휴 상태의 모든 계정에 병렬로 재생하고(이미 측정된 계정과 스로틀된 계정도 포함 — 그쪽 429 응답도 신뢰할 수 있는 헤더를 담고 있습니다) `measured/targets` 개수를 정직하게 보고합니다. 그 요청 형태는 프록시를 실제로 통과한 2xx 응답에서만 확정되므로, 요청이 한 번도 성공하지 않았다면 `R`은 페이로드를 추측하는 대신 아직 프로브 템플릿이 없다고 알립니다. 모델 범위 주간(Fable) 창이 없는 계정에는 보충 프로브를 한 번 더 보냅니다 — 그 창은 Fable 등급 요청에 대한 응답에만 나타나기 때문입니다. `R`은 모든 계정의 구독 상태도 다시 읽으므로, 방금 결제한 계정은 6시간 주기 갱신을 기다리지 않고 `past_due` 표시가 사라집니다. 측정하는 동안 푸터에는 노란 스피너와 함께 읽은 계정 수와 경과 시간이 표시되고, 각 행의 측정 시각 열에는 그 계정을 읽을 때까지 스피너가, 읽고 나면 초록색 `✓ updated`가 표시됩니다. 끝나면 읽지 못한 계정은 몇 초 동안 빨간 `✗`와 이유(`blocked`, `re-login`, `retrying`, 또는 `403` 같은 조회 실패 상태 코드)를 보여 주고, 푸터는 결과를 초록·노랑·빨강으로 요약하며 그런 계정을 최대 세 개까지 이름으로 알려 줍니다. `R`은 `agy`도 다시 읽습니다. Gemini 줄도 그 읽기가 끝날 때까지 같은 방식으로 돌아가다가(계정 측정이 끝난 뒤 푸터가 최대 35초 기다림) `✓ updated` 또는 `✗`와 이유를 보여 주고, 푸터 요약 끝에 `Gemini ✓` 또는 `Gemini ✗`가 붙습니다.

서버는 5분마다 스스로 워밍업도 합니다(`warmupIntervalMs`, `0`이면 비활성화). 업스트림에서 이미 리셋된 할당량 창을 정리하고 아직 측정되지 않은 계정만 측정하므로, 안정된 상태에서는 틱당 비용이 들지 않고 창이 넘어가면 `R`을 누르지 않아도 다시 채워집니다. 업스트림이 끝내 할당량을 보고하지 않는 계정은 세 번 헛수고한 뒤 제외되며, 해당 창이 리셋되거나 `R`을 누르면 그 예산이 다시 주어집니다.

Gemini는 중계하지 않고 사용량만 보여 줍니다. Antigravity CLI(`agy`)가 설치돼 있으면 서버가 10분마다(`gemini.intervalMs`) 그리고 `R`을 누를 때 `agy usage --json`을 실행하고, 대시보드에 읽기 전용 **Gemini usage** 섹션을 그립니다. 모델 그룹(Gemini 모델, Claude·GPT 모델)마다 한 줄씩 주간 한도와 5시간 한도를 보여 줍니다. 수치는 `agy`에 로그인된 계정 하나의 것입니다. TeamAI는 Google 자격 증명을 갖지 않고, Gemini 세션을 띄우지 않으며, 계정을 전환하지 않습니다("범위와 준수 사항" 참고). 이 조회는 할당량을 쓰지 않습니다. `teamai usage`에는 `gemini` 키로 들어가며, `agy`를 한 번도 읽지 못했으면 `null`입니다. `agy`는 서버의 `PATH`와, 설치기가 까는 위치인 `~/.local/bin`에서 찾으며 둘 다 없으면 섹션이 나타나지 않습니다. 다른 곳에 있으면 `gemini.command`에 전체 경로를 지정하고, 읽기를 멈추려면 `gemini.enabled`를 `false`로 두세요.

유휴 계정도 같은 5분 주기로 살아 있게 유지됩니다. 토큰이 만료되어 가거나 마지막 시도가 실패한 계정은 한 번에 하나씩 갱신됩니다. 평소 트래픽은 일부 계정에만 몰리고 워밍업은 일부러 토큰을 갱신하지 않으므로, 이 처리가 없으면 아무도 쓰지 않는 계정의 리프레시 토큰 체인이 만료되어 업스트림에서 무효화될 수 있습니다. 이 스윕은 의도적으로 순차 실행합니다 — 오랜 다운타임 뒤에 전체 계정을 한꺼번에 갱신하면 토큰 엔드포인트가 순간적으로 몰려 rate limit에 걸리기 때문입니다.

갱신 실패는 원인별로 구분되고, 대시보드 `state` 열에 어느 쪽인지 표시됩니다. 토큰 엔드포인트가 응답하지 않았거나(시간 초과, 연결 끊김) 과부하·장애를 알린 경우(429, 5xx)는 노란색 `retrying`으로 표시됩니다. 토큰이 죽은 것이 아니라 계정만 잠시 빠져 있는 상태이며, 릴레이가 30초 뒤부터 최대 4분까지 간격을 두 배씩 늘려 가며 응답할 때까지 다시 시도하므로 재로그인할 필요가 없습니다. 토큰 엔드포인트가 거부한 경우(리프레시 토큰이 폐기·만료됨)만 빨간색 `error`로 표시되며, 이때만 `teamai login`이 필요합니다. 빨간색 `blocked`는 토큰 문제가 아닙니다. Claude가 `403 oauth_not_allowed_for_organization`으로 답한 경우로, Anthropic은 구독이 연체된 동안 이렇게 막습니다. 이 계정은 30분마다 재시도하는 대신 즉시 빠지고, 할당량을 쓰지 않는 사용량 엔드포인트를 워밍업 주기마다 다시 읽어서 응답이 돌아오면(결제가 끝나면) 저절로 복귀합니다. 사용량 조회가 실패하면 측정 시각 열이 빨간색으로 바뀌고 이유를 표시합니다(`3h ago (403)`). 숫자는 마지막으로 알던 값이지만, 지금은 아무것도 갱신하지 못하고 있다는 뜻입니다. 실패와 복구는 계정 라벨과 함께 요청 로그와 분리된 알림 기록에 남고, `teamai status`가 계정 표 아래에 최근 10건을 보여 줍니다.

학습된 할당량(사용량, 창, 리셋 시각, 구독 프로필)은 디스크에 기록되어 다음 기동 시 복원되므로, 대시보드와 정렬은 재측정 없이 재시작을 넘어 유지됩니다. `R`이 재생하는 프로브 형태도 같은 방식으로 유지됩니다. 다만 응답 단위 신호는 유지하지 않습니다 — 쿨다운이나 오류는 재시작 시 의도적으로 버리므로, 오래된 429의 retry-after 때문에 계정이 다시 벤치되는 일이 없습니다. 정말로 소진된 계정이라면 다음 요청이 올바른 상태를 다시 도출합니다.

계정당 동시 처리 한도를 합친 것보다 많은 요청이 한꺼번에 도착하면, 릴레이는 요청 본문을 읽기도 전에 초과분을 `429`(`x-teamai-429-reason: concurrency_saturated`)로 거절합니다 — 무제한으로 본문을 버퍼링하지 않기 위함입니다. "사용 가능한 계정 없음" 429에서도 같은 헤더로 바쁜 상태(`concurrency_saturated`)와 소진된 상태(`quota_exhausted`)를 구분합니다.

`~D-N` 구독 값은 확정된 만료일이 아니라 추정치입니다. Anthropic의 프로필 엔드포인트는 구독 상태와 생성 시각은 주지만 현재 청구 주기의 종료일은 주지 않습니다. 그래서 TeamAI는 다음 월간 청구 기념일을 추정하고 `~`로 표시합니다. 프로필 상태는 서버 기동 시, 이후 6시간마다, 그리고 `R`을 누를 때 갱신됩니다.

## 다른 세션·스크립트에서 사용량 확인

대시보드는 사람용이고, `teamai usage`는 같은 데이터를 나머지 모두에게 줍니다. 다른 Claude Code·Codex 세션, 셸 스크립트, 상태줄, 긴 작업을 시작할지 판단하는 에이전트가 쓸 수 있습니다.

```bash
teamai usage                    # 표: 계정별 모든 창과 리셋까지 남은 시간
teamai usage --json             # 같은 내용을 JSON으로
teamai usage --json --redact full   # 계정을 "account #N"으로 표시
```

```text
TeamAI usage (live from the server, 2026-11-17T02:17:41.007Z)

claude: 3/9 available, next reset 9h43m
  ○ account #1  7d 98% (2d15h)  7d_oi 100% (2d15h)
  ● account #5  7d 5% (6d17h)  7d_oi 8% (6d17h)
  ● account #6  7d 35% (3d11h)  7d_oi 69% (3d11h)  [2 in flight]

codex: 1/1 available, next reset 1d5h
  ● account #8  primary 37% (1d5h)  secondary 0%
```

릴레이가 돌고 있으면 서버 메모리에서 실시간으로 답합니다. 진행 중 요청 수와 쿨다운 사유도 함께 나옵니다. 서버가 꺼져 있거나 이 엔드포인트가 없는 예전 버전이면 `state.json`으로 같은 보고서를 만들고, 어느 쪽인지는 `source`에 적힙니다. 답하려고 새로 측정하지 않으므로 할당량을 쓰지 않습니다. 몇 번을 불러도 괜찮습니다.

JSON(일부 생략):

```json
{
  "source": "live",
  "generatedAt": "2026-11-17T02:17:41.007Z",
  "providers": {
    "claude": {
      "summary": { "accounts": 9, "enabled": 9, "available": 3, "nextResetAt": "2026-11-17T12:00:00.475Z" },
      "accounts": [{
        "id": "…", "label": "de•••••••••w@gm•••.com", "enabled": true, "priority": null,
        "plan": "default_claude_max_20x", "usage": 0.05,
        "windows": { "7d": { "usage": 0.05, "resetsAt": "…", "resetsInMs": 579600000 },
                     "7d_oi": { "usage": 0.08, "resetsAt": "…", "resetsInMs": 579600000 } },
        "measuredAt": "…", "resetTickets": null, "cooldownUntil": null, "cooldownReason": null,
        "error": null, "errorKind": null, "measureError": null, "inflight": 0, "available": true
      }]
    },
    "codex": { "summary": { "…": "…" }, "accounts": [] }
  }
}
```

`usage`는 0~1 사이의 비율입니다. 창 이름은 업스트림이 보고하는 그대로입니다. Claude는 `7d`(전체 주간), `7d_oi`(최상위 모델 주간), 남아 있는 동안의 `5h`이고, Codex는 `primary`·`secondary`, Grok은 `weekly`입니다. `available`은 켜져 있고, 오류가 없고, 쿨다운 중이 아니고, `switchThreshold` 미만이라는 뜻입니다. `state.json`에서 만든 보고서면 `inflight`는 `null`입니다. `resetTickets`는 Codex 계정과 티켓을 한 번도 읽지 못한 Claude 계정에서는 `null`이고, 그 외에는 `{ general, fable, nextExpiry, readAt, stale }`입니다. `stale`은 그 수가 하루 넘게 지난 값이라는 뜻입니다. 계정 주소는 캡처와 같은 방식으로 가려지고(`--redact`), 토큰·자격증명은 보고서에 절대 들어가지 않습니다.

### HTTP 엔드포인트

같은 보고서를 제어 포트에서 줍니다. 이 포트는 `127.0.0.1`에만 열려 있고, 다른 경로와 똑같이 릴레이 클라이언트 토큰이 있어야 합니다.

```bash
curl -s -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:3556/usage?redact=partial"
```

`3556`은 `proxy.controlPort`의 기본값입니다. 바꿨다면 설정한 값을 쓰세요(`jq .proxy.controlPort ~/.config/teamai/config.json`). `tac`로 시작한 세션 안에서는 `$ANTHROPIC_AUTH_TOKEN`이 곧 그 토큰입니다. 그 밖의 곳에서는 토큰을 설정에서 직접 읽는 `teamai usage --json`이 더 간단합니다.

### 이렇게 활용할 수 있습니다

**긴 작업 전에 확인하기.** 에이전트나 스크립트가 할당량을 많이 쓸 작업을 시작하기 전에 남은 여유를 확인합니다.

```bash
available=$(teamai usage --json | jq '.providers.claude.summary.available')
[ "$available" -gt 0 ] || { echo "No Claude account free right now"; exit 1; }
```

**실패하는 대신 리셋까지 기다리기.** 배치 작업이 가장 빠른 창이 넘어갈 때까지 잠시 쉽니다.

```bash
until [ "$(teamai usage --json | jq '.providers.claude.summary.available')" -gt 0 ]; do
  sleep 600
done
```

**Claude Code 상태줄에 표시하기.** `~/.claude/settings.json`의 `statusLine`이 작은 스크립트를 가리키게 합니다. 엔드포인트를 직접 읽어서 빠릅니다.

```bash
#!/bin/sh
# ~/.claude/teamai-statusline.sh
config="${TEAMAI_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/teamai}/config.json"
port=$(jq -r '.proxy.controlPort // 3556' "$config")
curl -s -m 1 -H "Authorization: Bearer $ANTHROPIC_AUTH_TOKEN" "http://127.0.0.1:$port/usage" |
  jq -r '.providers.claude.summary |
    "TeamAI \(.available)/\(.enabled) free" +
    (if .nextResetAt then " · reset in \(((.nextResetAt | sub("\\.[0-9]+Z$";"Z") | fromdate) - now) / 3600 | floor)h" else "" end)'
```

```json
{ "statusLine": { "type": "command", "command": "~/.claude/teamai-statusline.sh" } }
```

**에이전트에게 알려 주기.** 프로젝트의 `CLAUDE.md`나 `AGENTS.md`에 "길거나 병렬인 작업 전에 `teamai usage --json`을 실행해 `providers.claude.summary.available`을 확인할 것" 한 줄을 넣으세요. 그 프로젝트의 모든 세션이 대시보드를 열지 않고도 남은 여유를 볼 수 있습니다.

**바닥나면 알림 받기.** cron이나 LaunchAgent가 요약을 주기적으로 읽다가 `available`이 0이 되면 알림을 보내게 할 수 있습니다. `errorKind`가 `refused`인 계정 목록을 뽑으면 다시 `teamai login`이 필요한 계정도 알 수 있습니다(`unreachable`은 릴레이가 알아서 재시도 중이라는 뜻이고, `blocked`는 조직이 OAuth를 거부한다는 뜻이니 그 계정의 결제를 확인하세요). `measureError`는 마지막 사용량 조회가 실패한 이유(`403`, `timeout`)이며, 측정에 성공하면 `null`이 됩니다.

## 설정

설정과 자격증명은 `$TEAMAI_HOME`에 저장되며, 없으면 `$XDG_CONFIG_HOME/teamai`, 그다음 `~/.config/teamai` 순으로 결정됩니다. 프록시는 `127.0.0.1`에 바인딩하며 생성된 로컬 클라이언트 토큰을 요구합니다.

`config.json`은 첫 실행 시 다음 기본값으로 생성됩니다.

| 키 | 기본값 | 의미 |
| --- | --- | --- |
| `proxy.host` | `127.0.0.1` | 바인드 주소. 설계상 루프백 전용. |
| `proxy.claudePort` | `3456` | Claude 릴레이 포트. |
| `proxy.codexPort` | `3457` | Codex 릴레이 포트. |
| `proxy.grokPort` | `3458` | Grok 릴레이 포트. 선택 사항이며, 이 키가 없는 이전 설정은 기본값을 씁니다. |
| `proxy.controlPort` | `3556` | TUI와 `teamai usage`가 통신하는 제어 채널(`/probe`, `GET /usage`). |
| `proxy.clientToken` | 자동 생성 | 릴레이되는 모든 클라이언트가 보내야 하는 로컬 토큰. |
| `switchThreshold` | `0.98` | 이 사용률을 넘으면 해당 계정을 더 이상 선택하지 않음. |
| `warmupIntervalMs` | `300000` | 백그라운드 재측정 주기. `0`이면 비활성화. |
| `maxConcurrentPerAccount` | `16` | 계정당 동시 처리 요청 수. `0`이면 무제한. |
| `fableReserveThreshold` | `0.8` | 이 값 이상으로 Fable 창을 쓴 계정을 비-Fable 요청에 우선 배정. `1`이면 모델 인식 라우팅 비활성화. |
| `display.hidden` | — | 선택. `v` 메뉴에서 끈 대시보드 항목, 예: `["section:codex", "activity"]`. 표시 전용. |
| `gemini.enabled` | `true` | `agy usage --json`으로 Gemini 할당량을 읽을지 여부. `agy`가 설치돼 있지 않으면 아무것도 읽지 않습니다. |
| `gemini.command` | `agy`, 없으면 `~/.local/bin/agy` | 실행할 Antigravity CLI. 서버의 `PATH`에 없으면 전체 경로를 지정합니다. |
| `gemini.intervalMs` | `600000` | Gemini 할당량을 읽는 주기. 최소 `60000`. |
| `proxy.legacyPorts` | — | 선택. 프로바이더별로 계속 응답할 추가 포트 — 예: `{ "claude": [3400] }`. |
| `sync.role` | — | 선택. `"follower"` 로 두면 이 기기가 다른 기기의 로그인을 따라간다(아래 참고). |
| `sync.peer` | — | 리더의 ssh 대상. `~/.ssh/config` 별칭도 된다. |
| `sync.providers` | `["claude"]` | 로그인을 따라갈 제공자. |
| `sync.intervalMs` | `120000` | 리더의 credentials 를 읽는 주기. |
| `sync.failoverAfterMs` | `0` | 리더에 이만큼 닿지 않고 토큰이 곧 만료되면 여기서 직접 갱신한다. 그 토큰은 리더가 돌아오면 되돌려 준다. `0` 이면 끈다. |
| `sync.node` | `node` | 되돌려 줄 때 리더에서 쓸 `node`(비로그인 ssh 는 `PATH` 가 짧다). |
| `sync.path` | `~/.config/teamai/credentials.json` | 리더의 credentials 파일. |

다른 프로세스가 포트를 이미 점유하고 있다면 포트를 바꾸세요. 기동 실패의 가장 흔한 원인이며, 이유는 `server-start.log`에 남습니다.

클라이언트는 기동 시점에 베이스 URL을 전달받고 이후에는 재지정할 수 없으므로, `config.json`에서 포트를 옮기면 이미 열려 있던 모든 세션이 connection refused로 끊길 수 있습니다. 그래서 릴레이는 내장 기본 포트와 사용자가 나열한 `proxy.legacyPorts`에도 함께 응답해, 포트를 바꿔도 열린 세션이 살아 있게 합니다. 다른 프로세스가 이미 점유한 레거시 포트는 메인 포트에 영향을 주지 않고 건너뛰며, 기동 이후 발생한 소켓 오류는 릴레이를 죽이지 않고 로그로만 남깁니다.

### 두 기기에서 같은 계정 쓰기

Claude 갱신 토큰은 그것을 대체하는 갱신 한 번에 소진된다. `credentials.json` 을 다른 기기로 복사하면 두 기기가 서로를 로그아웃시킨다 — 먼저 갱신한 쪽만 살고 다른 쪽은 "re-login needed" 가 된다. 기기마다 따로 로그인하거나(`teamai login` 은 매번 독립된 로그인을 만든다) 한 기기가 다른 기기를 따라가게 한다.

```json
"sync": { "role": "follower", "peer": "my-laptop", "failoverAfterMs": 1800000 }
```

팔로워는 리더도 가진 계정을 직접 갱신하지 않는다. `sync.intervalMs` 마다 `ssh <peer>`(키 인증, 비대화식)로 리더의 `credentials.json` 을 읽어 자기 것보다 만료가 늦은 토큰을 채택하므로, 리더에서 한 번만 다시 로그인하면 두 기기 모두 풀린다. 팔로워에만 있는 계정은 평소처럼 갱신하고, 방금 401 을 받은 토큰은 만료 전처럼 보여도 다시 쓰지 않는다.

`sync.failoverAfterMs` 를 두면, 리더에 그만큼 닿지 않을 때(ssh 연결 자체가 실패) 팔로워가 곧 만료될 토큰을 직접 갱신하고, 다시 닿으면 더 새 토큰을 리더의 `credentials.json` 에 되돌려 넣는다. 리더는 이를 채택하고 갱신 직전마다 자기 파일을 다시 읽으므로, 팔로워가 이미 쓴 갱신 토큰을 다시 쓰지 않는다. 리더가 보통 닿는 환경이면 끄는 편이 낫다 — 깨어 있지만 팔로워와만 끊긴 리더는 같은 갱신 토큰을 두고 경합한다.

## 범위와 준수 사항

0.1 버전은 구독 OAuth 계정과 래퍼로 실행하는 CLI 세션을 대상으로 합니다. 공개 OpenAI 호환 API를 제공하지 않고, Claude 요청을 Codex 요청으로 변환하지 않으며, Codex Desktop을 지원하지 않고, 서로 다른 사람의 자격증명을 함께 묶지 않습니다. 제공자의 약관과 정책 준수 책임은 사용자에게 있습니다. 프로덕션·상업용 API 워크로드에는 제공자의 공식 API 과금 체계를 쓰세요.

**Gemini / Antigravity는 의도적으로 지원하지 않습니다.** Google의 Antigravity 약관(6조, 2026년 12월 1일 개정)과 FAQ는 TeamAI relay가 하는 일을 그대로 금지합니다. 서드파티 소프트웨어에서 Antigravity 이용 권한이나 자격 증명(예: OAuth 토큰)을 직접 사용하는 것, 그리고 Antigravity 실행 환경을 외부 에이전트 루프나 추론 백엔드용 단순 모델 프록시로 용도 변경하는 것입니다. 개인 이용 권한을 여러 사용자 간에 공유·통합 사용·재판매하는 것도 금지됩니다. 위반하면 Antigravity 액세스가 정지될 수 있고, 이의 제기 절차가 있으며, 약관상 Google 계정 전체에는 영향이 없습니다. FAQ가 허용하는 것, 즉 수정하지 않은 Antigravity CLI를 헤드리스 모드(`agy -p`)로 실행하거나 다른 실행 환경에서 도구·서브에이전트로 호출하는 것으로는 쿼터가 떨어졌을 때 세션을 다른 계정으로 옮길 수 없습니다. 또한 Antigravity CLI에는 문서화된 엔드포인트 변경 방법이 없고 개인 계정 로그인을 OS 키체인에 두기 때문에, 묶어 쓰려면 TeamAI가 Google 토큰을 직접 보관해야 하는데 이것이 약관이 가장 먼저 금지하는 일입니다. Google이 서드파티 에이전트를 Gemini에 연결하는 방법으로 안내하는 것은 Google AI Studio 또는 Gemini Enterprise Agent Platform의 Gemini API 키인데, 이는 구독 계정 풀이 아니라 사용량 기반 과금이라 TeamAI의 범위 밖입니다. 대신 TeamAI는 수정하지 않은 `agy usage --json`을 실행해(FAQ가 허용하는, CLI를 도구로 호출하는 방식) `agy`에 로그인된 계정 하나의 할당량을 읽고, 대시보드와 `teamai usage`에 보여 줍니다. Gemini 세션을 띄우거나 중계하거나 계정을 전환하지는 않습니다.

## 개발

```bash
npm run typecheck
npm test
npm run lint
```

파생 저작물 관련은 [NOTICE](NOTICE), 로컬 보안 모델은 [SECURITY.md](SECURITY.md)를 참고하세요.

> Translation update pending: see the canonical English README for nested Codex relay configuration inheritance.

<!-- transient-recovery-2026-09-22 -->
일시적인 상위 서버 오류는 원래 HTTP 상태·본문·Retry-After를 유지합니다. 계정 전환 후 최대 2회 재시도하며, 대기는 회당 10초·합계 20초 이내입니다. 더 긴 대기는 클라이언트에 전달하고 성공한 스트림은 재실행하지 않습니다. 중복 재시도를 막기 위해 Codex HTTP 재시도는 계속 비활성화합니다. 빌드 후 릴레이를 재시작해야 적용됩니다.
