# 정기 초안 작업 방법

예약 작업(화·금 저녁, 한국 시간)이 실행될 때마다 이 순서대로 **한국어 초안 1편**을 만들어 EmDash에 draft로 넣습니다.
글은 절대 발행하지 않습니다. 검토와 발행·예약 발행은 사람이 EmDash 관리 화면에서 합니다.

| 항목 | 값 |
|---|---|
| 저장소·브랜치 | `AbundancebyJ/tipmonk_inogkim`, `claude/bold-johnson-3d1pok` |
| EmDash 사이트 | `https://my-emdash-site.jingfaith.workers.dev` (도메인을 바꾸면 이 줄과 아래 명령을 고칩니다) |
| 관리 화면 | `https://my-emdash-site.jingfaith.workers.dev/_emdash/admin/` |
| 주제 목록 | [`topics.md`](topics.md) |

## 1. 준비

1. 저장소를 위 브랜치로 받고 최신 상태로 맞춥니다(`git pull`).
2. `npm ci`로 의존성을 설치합니다.
3. 문체와 구조의 기준으로 기존 글 두 편을 끝까지 읽습니다.
   - `content/posts/tag-along-vs-drag-along/ko.mdx` (개념 스터디)
   - `content/posts/naver-poshmark-2022/ko.mdx` (딜 분석, 공시 링크·DealBox·검수 체크리스트의 예)

## 2. 주제 고르기

- `topics.md`에서 맨 위의 `- [ ]` 항목 하나를 고릅니다.
- `- [ ]` 항목이 없으면 최근 1~3개월 DART·SEC 공시에서 눈에 띄는 M&A 건을 하나 골라, 그 주제를 `topics.md`에 한 줄 추가하고 씁니다.
- `content/posts/`에 이미 같은 주제의 글이 있으면 건너뛰고 다음 항목을 씁니다(건너뛴 줄에는 `(건너뜀: 이유)`를 붙입니다).

## 3. 조사

- 숫자, 날짜, 거래 조건은 **1차 출처(공시 원문)**로 확인합니다. 확인한 공시는 본문에 링크로 남깁니다.
- **SEC**: 요청 전에 `SEC_USER_AGENT` 환경 변수가 잡혀 있는지 먼저 확인하고(`[ -n "$SEC_USER_AGENT" ]`), 모든 요청에 `curl -A "$SEC_USER_AGENT"`처럼 그 변수를 씁니다. **연락처 주소를 명령에 직접 쓰지 않습니다.** `data.sec.gov`(submissions, companyfacts), `www.sec.gov/Archives/edgar/data/...`, `efts.sec.gov`(전문 검색)를 씁니다.
- **DART**: `dart.fss.or.kr`의 공시 뷰어 페이지를 읽습니다. 문서가 CP949(EUC-KR)이면 `iconv -f cp949 -t utf-8`로 바꿉니다. OpenDART API 키는 이 환경에 없습니다.
- 네트워크가 막힌 사이트는 우회하지 말고, 그 내용이 필요하면 검수 체크리스트에 "확인 필요"로 남깁니다. 환경의 네트워크 설정은 바꾸지 않습니다.
- 공시로 확인하지 못한 내용은 본문에 쓰지 않거나, 쓴다면 근거와 함께 **추정**이라고 밝힙니다.

## 4. 글 쓰기: `content/posts/<slug>/ko.mdx`

- `<slug>`: 영문 소문자·숫자·하이픈. 딜이면 `회사-대상-연도` 꼴(예: `naver-poshmark-2022`).
- frontmatter:

  ```yaml
  ---
  title: "제목"
  description: 목록과 검색 결과에 나오는 한두 문장 요약
  date: YYYY-MM-DD        # 작성일(한국 시간)
  category: deals         # concepts | deals | filings | event-studies
  tags: [M&A, DART, 공개매수]
  tagsEn: [M&A, DART, tender offer]   # tags와 같은 순서의 영어 이름. 태그 주소(slug)와 영어 화면 이름이 됩니다
  cover:                  # 대표 이미지에 크게 넣을 숫자 하나(선택)
    figure: "10억 달러"
    label: "어도비가 피그마에 낸 역해지수수료"
  draft: true
  ---
  ```

  - 대표 이미지(EmDash featured image, 링크 공유 썸네일, 영상 썸네일 바탕)는 변환 때 제목·카테고리·`cover`로 자동으로 만들어집니다. 제목은 `주제: 부제` 꼴이면 콜론 앞이 큰 제목, 뒤가 부제로 들어갑니다.
  - `cover.figure`는 글의 핵심 숫자 하나를 말하기 쉬운 형태로(예: "16억 달러", "주당 $17.90", "약 -19%"), `label`은 그 숫자가 무엇인지 한 줄(20자 안팎)로 씁니다. 글에 나온 숫자만 씁니다. 마땅한 숫자가 없으면 `cover`를 빼거나 짧은 대비 문구를 넣습니다.

  - 태그는 `tools/emdash-migrate/data/terms.json`에 이미 있는 것(예: `M&A`, `DART`, `SEC`, `크로스보더`, `이벤트스터디`)을 먼저 씁니다. 같은 태그는 같은 한국어·영어 이름을 씁니다.
- 본문 맨 위에 검수 체크리스트를 MDX 주석으로 넣습니다. 확인한 것은 `[x]`와 근거, 남은 것은 `[ ]`와 확인 방법:

  ```mdx
  {/*
  검수 체크리스트 (게시 전 삭제)
  - [x] 확인한 내용 — 근거 공시
  - [ ] 남은 확인 사항 — 어디서 무엇을 보면 되는지
  */}
  ```

- 쓸 수 있는 컴포넌트(사용법은 기존 글 참고):
  - `<Dart rcp="접수번호">공시 이름</Dart>`, `<Sec cik="CIK" acc="접수번호">문서 이름</Sec>`: 공시 원문 링크
  - `<DealBox title="..." items={[["항목", "내용"], ...]} filings={[...]} />`: 딜 요약표(딜 분석 글)
  - `<Callout>...</Callout>`: 핵심 정리
  - `<Diagram ... />`: 도식(아래 "도식"). **글마다 하나는 넣습니다.**
  - `<EventStudy>`는 쓰지 않습니다. 주가 데이터는 GitHub Actions("Fetch event-study data")로만 받을 수 있으므로, 상장사 딜이면 체크리스트에 "이벤트 스터디 추가 검토(content/events.json에 항목 추가 후 워크플로 실행)"를 남깁니다.
- 문체는 기존 글처럼 "~합니다"체, `##` 소제목, 표, 끝에 출처를 둡니다.

### 도식 (`<Diagram>`)

글의 핵심 구조를 상자와 화살표로 그린 그림 하나를 넣습니다: 누가 누구에게 돈·주식을 주는지, 인수 구조(인수자 → SPC → 대상 회사), 권리의 방향 같은 것. 블로그에는 SVG로, EmDash에는 PNG로 들어가고(구글 이미지 검색 대상), 영상 장면으로도 씁니다. 표를 그림으로 바꾸는 게 아니라 표와 따로 넣습니다.

```mdx
<Diagram
  id="fee-direction"
  title="거래가 깨지면 누가 누구에게 내나"
  alt="대상 회사와 인수자 사이의 두 화살표. 대상 회사가 다른 제안으로 갈아타면 인수자에게 해지수수료를 내고, 인수자가 거래를 끝내지 못하면 대상 회사에 역해지수수료를 낸다."
  caption="(선택) 그림 아래 한 줄 설명"
  nodes={[
    { id: "target", label: "대상 회사", note: "예: 포시마크", at: [0, 0] },
    { id: "buyer", label: "인수자", note: "예: 어도비", at: [0, 1], tone: "accent" },
  ]}
  edges={[
    { from: "target", to: "buyer", label: "해지수수료\n다른 제안으로 갈아탈 때" },
    { from: "buyer", to: "target", label: "역해지수수료\n거래를 끝내지 못할 때", dashed: true },
  ]}
/>
```

- 위치: 그 구조를 설명하는 문단이나 목록 바로 뒤. 바로 앞 블록이 문단·제목·목록이어야 합니다(표 바로 뒤에는 두지 않습니다).
- `id`: 영문 소문자·숫자·하이픈. `alt`: 그림이 보여 주는 내용을 한두 문장으로(검색과 화면 읽기 프로그램용). 필수입니다.
- `at: [행, 열]`: 행 0~3, 열 0~2. 상자는 5개 이하, 열은 2개가 가장 읽기 좋습니다.
- 상자 `label`은 8자 이내, `note`는 15자 이내. 화살표 `label`은 `\n`으로 두 줄까지(첫 줄에 이름, 둘째 줄에 조건·금액).
- `tone: "accent"`는 주인공(인수자 등) 하나에, `"muted"`는 사라지거나 부수적인 것(합병으로 소멸하는 SPC 등)에 씁니다. `dashed: true`는 조건부·선택적 흐름에 씁니다.
- 금액·비율은 글에 나온 것만, 말하기 쉬운 형태로 씁니다.
- 영어판(`en.mdx`)은 만들지 않습니다.

### 영상으로 옮기기 쉬운 구성

나중에 10분 안쪽의 짧은 영상으로 만들기 쉽도록, 글의 뼈대를 영상 장면 순서와 맞춥니다.

| 순서 | 글에서 | 영상에서 |
|---|---|---|
| 1 | 첫 문단: 질문이나 의외의 사실 하나로 시작(2~3문장) | 오프닝 훅(약 20초) |
| 2 | `## 한 줄 요약`: 결론을 1~3문장으로 먼저 | 요약 화면(약 30초) |
| 3 | 본문 `##` 섹션 3~5개 | 섹션 하나 = 장면 하나(1~2분) |
| 4 | `## 정리`: 핵심 3가지를 번호 목록으로 | 마무리(약 30초) |
| 5 | 출처 | 설명란에 넣을 링크 |

- 각 `##` 섹션의 **첫 문장**은 그 장면의 핵심 메시지로 씁니다. 자막이나 슬라이드 제목으로 그대로 쓸 수 있게 한 문장으로 끝냅니다.
- 각 섹션에 **화면에 띄울 자료를 하나 이상** 둡니다: 표, DealBox, 시간순 목록(타임라인), 숫자 비교. 긴 문단 나열은 피합니다.
- 숫자는 정확한 값은 표에 두고, 문장에서는 말하기 쉬운 형태(예: "약 16억 달러")를 함께 씁니다.
- 전문 용어는 처음 나올 때 한 문장으로 풀어 씁니다.
- 분량: 표를 뺀 본문이 공백 제외 3,000~4,500자 정도. 이보다 길어지면 덜 중요한 내용은 표로 옮기거나 다음 글 주제로 `topics.md`에 남깁니다.

## 4-1. 영상 구성안: `content/videos/<slug>.md`

글과 같은 내용으로 영상 구성안을 따로 만듭니다. 이 파일은 사이트와 EmDash에 올라가지 않고 저장소에만 남습니다.

```markdown
# <글 제목> — 영상 구성안 (약 N분)

- 원본 글: content/posts/<slug>/ko.mdx
- 대표 이미지: tools/emdash-migrate/data/media/<slug>.ko.cover-*.jpg (썸네일 바탕)
- 썸네일 문구 후보: 짧은 문구 2~3개

| 장면 | 시간 | 화면 | 핵심 메시지 |
|---|---|---|---|
| 1. 오프닝 | 0:00–0:20 | (무엇을 띄울지) | (한 문장) |
| 2. 한 줄 요약 | … | … | … |
| … | … | … | … |
| 마무리 | … | … | … |

## 화면 자료
- 공시 원문에서 캡처할 곳: 공시 이름, 링크, 어느 표·문단인지
- 도식: tools/emdash-migrate/data/media/<slug>.ko.<도식 id>-*.png — 어느 장면에 쓸지
- 글의 표·DealBox 중 그대로 쓸 것

## 내레이션 초안
장면별로 2~5문장, 말하는 투("~입니다", "~죠")로.
```

- 전체 길이는 10분 이내로 잡습니다. 내레이션은 공백 제외 약 2,700자 이하(분당 약 300자 기준).
- 내레이션의 숫자와 사실은 글과 똑같아야 합니다. 글에서 추정이라고 한 것은 영상에서도 추정이라고 말합니다.

## 5. EmDash에 넣기

```bash
npm run emdash:convert
NODE_USE_ENV_PROXY=1 EMDASH_URL=https://my-emdash-site.jingfaith.workers.dev EMDASH_TOKEN=proxy-injected \
  node tools/emdash-migrate/import.mjs --only <slug>            # 미리 확인
NODE_USE_ENV_PROXY=1 EMDASH_URL=https://my-emdash-site.jingfaith.workers.dev EMDASH_TOKEN=proxy-injected \
  node tools/emdash-migrate/import.mjs --only <slug> --apply    # 실제로 넣기 (draft)
```

- EmDash API 토큰은 이 클라우드 환경에 사이트 주소용 네트워크 비밀값으로 저장돼 있어서, 프록시가 요청에 붙여 줍니다. `EMDASH_TOKEN`에는 실제 값이 아니라 자리표시자(`proxy-injected`)를 넣습니다.
- Node의 `fetch`는 `NODE_USE_ENV_PROXY=1`이 없으면 프록시를 거치지 않아 401이 납니다.
- `--keep-status`는 쓰지 않습니다. 이미 있는 글(같은 slug·언어)은 가져오기 스크립트가 건드리지 않습니다.
- 변환이 실패하면 MDX를 고쳐 다시 실행합니다(예: 태그 slug 충돌, `tagsEn` 길이 불일치, 도식의 `at` 범위·없는 상자 id).
- 변환은 대표 이미지와 도식을 Playwright(설치돼 있는 Chromium)로 PNG로 그립니다. 그린 뒤 **두 그림을 Read로 열어 직접 봅니다**: 글자가 잘리거나 겹치지 않는지, 화살표 방향과 숫자가 글과 맞는지. 이상하면 라벨을 줄이거나 `\n`으로 나누거나 배치(`at`)를 바꿔 다시 변환합니다.
- 가져오기는 새 글에 대표 이미지를 featured image로 넣습니다. `--fill-images`는 이미 있는 글에 이미지를 채우는 옵션인데, 예약 작업에서는 쓰지 않습니다.

### 막혔을 때

- EmDash가 `Database migrations are required`(503)를 내면: 직접 고치려 하지 말고 MDX만 커밋한 뒤 보고합니다.
- EmDash가 401/403을 내면: 토큰이 만료되거나 취소된 것입니다. MDX만 커밋하고, 환경 설정에서 사이트 주소의 토큰을 새로 넣어야 한다고 보고합니다.

## 6. 기록하고 올리기

1. `topics.md`에서 쓴 줄을 `- [x]`로 바꾸고 끝에 `` → `<slug>` (YYYY-MM-DD)``를 붙입니다.
2. 커밋하고 같은 브랜치에 push합니다: `content/posts/<slug>/ko.mdx`, `content/videos/<slug>.md`, `tools/emdash-drafts/topics.md`, `tools/emdash-migrate/data/`(이미지 포함, 변환이 지운 옛 이미지 파일의 삭제도 함께).
   - push가 거절되면(다른 쪽에서 먼저 올린 커밋) `git pull --rebase` 후 다시 push합니다.
   - 커밋 메시지: `Draft: <제목> (ko)`
   - `git push -u origin claude/bold-johnson-3d1pok`
3. `.import-state.json`은 커밋하지 않습니다(`.gitignore`에 있음).

## 7. 보고

한국어로 짧게:

- 만든 글의 제목과 slug, 관리 화면 링크
- 영상 구성안 링크(`https://github.com/AbundancebyJ/tipmonk_inogkim/blob/claude/bold-johnson-3d1pok/content/videos/<slug>.md`)와 예상 길이
- 검수 체크리스트에 남은 `[ ]` 항목 요약
- 건너뛰거나 막힌 것이 있으면 그 이유
