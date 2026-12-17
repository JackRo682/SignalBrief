# SignalBrief | AWS 이전 사전 검증

```mermaid
flowchart TD
  U["허용한 테스트 IP"] --> L["HTTPS ALB"]
  L --> F["사설 ECS Fargate · Next.js"]
  E["커밋별 ECR 이미지"] --> F
  F --> C["CloudWatch 로그"]
  S["PostgreSQL 백업 사본"] --> R["분리된 복원 작업"]
  R --> P[("격리 RDS PostgreSQL 16")]
```

**상태** · 운영 이전 전 단계입니다. AWS 배포, 실제 고객 데이터 복사, DNS 변경은 수행하지 않았습니다. CI는 격리된 Docker와 임시 PostgreSQL을 사용합니다.

### 검증 범위

기존 Next.js의 /api/release가 실행 커밋과 일치하는지 확인하고 별도 FastAPI 이미지도 빌드합니다. 테스트용 공개 설정으로 만든 이미지에 실제 Supabase 서비스 키를 넣지 않습니다. 로컬 Compose의 Alembic 스키마를 임시 PostgreSQL에 복원하고 public 테이블별 행 수와 내용 요약값을 비교합니다.

호스팅된 Supabase의 Auth, RLS, RPC, Edge Functions, Storage와 예약 수집기는 로컬 Alembic 스키마만으로 대체할 수 없습니다. 실제 이전 전에는 운영 스키마·확장·역할·권한·객체 목록을 대조하고 인증 리디렉션과 사용자별 조회 제한, 중복 수집 방지, 전체 검증 및 브라우저 테스트를 통과해야 합니다. 기존 수집기와 신규 작업자를 동시에 실행하지 않습니다.

### 실행 순서

1. 저장소 루트에서 [검증 워크플로](../../.github/workflows/aws-staging.yml)의 컨테이너·복원·Terraform 작업을 확인합니다.
2. 서울 리전의 분리된 AWS 계정과 예산, 스테이징용 ACM 인증서, 안전한 상태 저장소를 준비합니다. STAGING_ACCOUNT, TF_VAR_tester(공인 IP/32), TF_VAR_certificate_arn을 설정합니다. 별도 작업 디렉터리에서만 실행합니다.
3. bash migration/aws/stage.sh는 먼저 ECR만 만든 뒤 Git 커밋에서 이미지를 빌드하고 불변 태그로 등록합니다. 두 번째 계획 검토 후 적용하면 Fargate가 다이제스트 기준으로 배포됩니다. ALB는 GET과 HEAD의 허용 경로만 통과시킵니다. 스테이징 인증서 이름과 ALB 주소를 curl --connect-to로 연결해 검증합니다.
4. TF_VAR_enable_restore=true는 별도 복원용 RDS를 생성합니다. 기본은 꺼져 있습니다. 복원 보안 그룹을 부여한 별도 실행 환경과 제한된 DB 계정이 필요합니다. 웹 태스크는 DB에 직접 접근할 수 없습니다.
5. 운영 전환은 별도 작업입니다. 쓰기 중지, 최종 증분 반영, 데이터·권한 대조, 소량 트래픽 검증을 거칩니다. 오류가 나면 신규 쓰기를 멈추고 변경분을 대조한 뒤 기존 경로를 복구합니다. 신규 쓰기 이후 DNS만 되돌리면 데이터가 손실될 수 있습니다.

### 비용과 회수

검증 환경은 단일 NAT와 태스크 1개를 사용하므로 가용 영역 장애를 견디는 운영 구성이 아닙니다. NAT, ALB, 공인 IP, Fargate, RDS 등은 과금됩니다. 상태 파일은 Git에 넣지 않습니다. 환경 회수 시 RDS 삭제 보호와 최종 스냅샷을 먼저 검토하고 ECR 이미지를 보존할지 결정합니다. 자동 강제 삭제는 금지했습니다.


### 객체 저장소 복사 및 검증

원본 쓰기가 중지된 상태에서만 사용합니다. Python과 boto3 1.40 이상, 읽기 전용 SOURCE_KEY_ID, SOURCE_SECRET, SOURCE_ENDPOINT, SOURCE_REGION, SOURCE_BUCKET과 AWS 인증 및 TARGET_BUCKET이 필요합니다. 전용 비공개 대상 이름은 -rehearsal로 끝나야 합니다. 비밀 값은 Git이나 명령 인수에 넣지 않습니다. python migration/aws/objects.py는 검증만 합니다. --copy를 지정하면 누락 파일만 조건부 생성하고 양쪽 파일을 다시 읽어 SHA-256을 비교합니다. 키와 바이트를 검사하며 객체 버전, 권한, 서명 URL, 사용자별 접근 정책은 별도로 확인해야 합니다. 5GB를 초과하는 단일 객체는 별도 작업이 필요합니다.

[격리 환경 빌드 및 복원 기록](https://github.com/JackRo682/SignalBrief/actions/runs/50032504005) · 임시 데이터베이스의 public 테이블 30개를 복원해 검증했습니다.
