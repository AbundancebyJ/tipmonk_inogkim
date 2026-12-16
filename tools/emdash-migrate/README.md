# EmDash로 글 옮기기

`content/posts/`의 MDX 글을 [EmDash](https://github.com/emdash-cms/emdash) 사이트로 옮기는 도구입니다.
EmDash 1.8.0 기준으로 만들었고, 로컬 EmDash(Blog 템플릿, 한국어·영어 설정)에 실제로 넣어 확인했습니다.

| 파일 | 내용 |
|---|---|
| `data/posts.json` | 글마다 한 항목(한국어·영어 각각). 제목, 요약(`excerpt`), 본문(Portable Text), 분류, 원래 상태와 날짜 |
| `data/terms.json` | 카테고리·태그 목록과 한국어·영어 이름 |
| `data/media/*.png` | 이벤트 스터디 차트 이미지 |
| `import.mjs` | 위 데이터를 EmDash에 넣는 스크립트(Node 18 이상, 추가 설치 없음) |

데이터는 `npm run emdash:convert`(저장소 루트)로 다시 만들 수 있습니다. 변환 규칙은 `scripts/emdash/convert.tsx` 맨 위에 있습니다.

## 변환 방식 (단순 변환)

| MDX | EmDash |
|---|---|
| 본문, 표, 목록, 굵게 | 같은 서식 그대로 |
| `<Dart>`, `<Sec>` | 공시 원문 링크(새 창) |
| `<DealBox>` | 굵은 제목 + 2열 표 + "관련 공시" 링크 목록 |
| `<Callout>` | 인용문 |
| `<EventStudy>` | 차트 이미지(캡션 포함) + CAR 표 + 자료 출처 |
| `{/* 검수 체크리스트 */}` | 옮기지 않음(MDX 파일에만 남음) |
| frontmatter `description` | `excerpt` |
| `category`, `tags` | `category`, `tag` 분류(영어 이름은 영어판 태그에서) |

본문은 Markdown을 거치지 않고 Portable Text로 바로 바꿉니다. EmDash의 Markdown 변환은
`**태그얼롱(…)**과`처럼 한국어 조사 앞에서 끝나는 굵은 글씨를 놓치기 때문입니다.

## 옮기는 순서

1. **EmDash 사이트 만들기.** Cloudflare 계정에서 Blog 템플릿으로 만듭니다
   (`npm create emdash@latest` 또는 README의 Deploy 버튼).
   `astro.config.mjs`에 한국어를 기본으로 하는 다국어 설정을 넣어야 영어판이 번역으로 연결됩니다.

   ```js
   i18n: { defaultLocale: "ko", locales: ["ko", "en"] },
   ```

   `prefixDefaultLocale`은 켜지 마세요(관리 화면이 404가 됩니다). 이렇게 하면 한국어는 `/`, 영어는 `/en/` 아래로
   지금 사이트와 같은 주소 구조가 됩니다. 템플릿에 영어 페이지 경로(`/en/...`)는 따로 만들어야 합니다.

2. **API 토큰 만들기.** 관리 화면에서 개인 액세스 토큰(`ec_pat_...`)을 만듭니다. 필요한 권한은
   `content:read`, `content:write`, `media:write`, `taxonomies:manage`, `schema:read`입니다.

3. **미리 확인(dry run).** 아무것도 바꾸지 않고 할 일만 보여 줍니다.

   ```bash
   export EMDASH_URL=https://사이트주소
   export EMDASH_TOKEN=ec_pat_...
   node tools/emdash-migrate/import.mjs
   ```

4. **가져오기.**

   ```bash
   node tools/emdash-migrate/import.mjs --apply
   ```

   - 모든 글이 **draft**로 들어갑니다. 관리 화면에서 확인한 뒤 바로 발행하거나 예약 발행하세요.
   - 이미 게시했던 글(태그얼롱 글)을 원래 날짜로 바로 발행하려면 `--keep-status`를 붙입니다.
   - 한 편만: `--only naver-poshmark-2022`
   - 다시 실행해도 안전합니다. 같은 slug·언어의 글과 같은 slug의 분류는 건드리지 않고,
     올린 이미지는 `.import-state.json`(커밋하지 않음)에 기록해 다시 올리지 않습니다.
     이 파일은 사이트마다 다르니 다른 사이트에 넣을 때는 지우고 실행하세요.

## 알아 둘 점

- 영어판은 `translationOf`로 한국어판과 같은 번역 묶음이 됩니다. 분류는 묶음 전체가 공유하므로 한국어판에만 지정하고,
  영어 화면에서는 영어 이름이 나옵니다.
- 차트는 이미지로 바뀌므로 주가 데이터를 고치면 `npm run emdash:convert`로 이미지를 다시 만들고 올려야 합니다.
- 변환 후 MDX를 고쳤다면 `npm run emdash:convert`를 다시 실행하세요. 이미 EmDash에 들어간 글은 덮어쓰지 않으므로,
  그 뒤의 수정은 EmDash 관리 화면에서 하는 것이 맞습니다.
