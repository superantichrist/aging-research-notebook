# TF 연구 가능성: 학습 데이터, 방법론, 계산 비용
검토일: 2026-09-08

실제 공개 데이터의 메타데이터·서열표·모티프 패키지와 논문·공식 코드를 확인했다. 모델 학습과 RTX 2080 Ti 속도 측정, 클라우드 대여는 수행하지 않았다. 아래의 연구 설계와 예산 상한은 제안이다.

## 목표를 두 개의 연구 문제로 나누기

사용자의 목표는 인간의 정상 유지와 상태 전이를 이해하고 수명에 영향을 주는 제어 지식을 얻는 것이다. TF 연구에는 두 경로가 있다.

| 경로 | 배우려는 규칙 | 목표와의 관계 |
|---|---|---|
| A. 단백질–DNA 인식의 일반화 | TF 아미노산 + DNA → 결합 선호도·상대 에너지 | 아직 측정하지 않은 단백질의 인식 규칙을 예측하는 기반 |
| B. 결합에서 세포 상태로 연결 | DNA + TF의 양·파트너·상태 + 크로마틴 → 점유·전사 반응 | 어떤 조건과 개입이 상태를 유지·전환시키는지 설명하는 모델 |

현재 판단은 B를 장기 목표로 두고 A의 예측기를 필요한 범위에서 활용하는 것이다. 인간의 이미 알려진 TF를 연구할 때도 농도, 파트너, DNA 메틸화, 뉴클레오솜 경쟁에 관한 큰 공백이 남는다. A의 범용 모델을 먼저 완성해야 B를 시작할 수 있는 것은 아니다. 특정 TF나 연구 경로를 사용자 대신 확정한 상태는 아니다.

## 실제로 사용할 수 있는 학습 데이터

Codebook 주논문은 332개 미규명 후보와 61개 대조 단백질을 조사했고, 후보 중 177개에서 모티프를 얻었다. 2026년 논문이지만 상당한 데이터가 그전에 공개되었다. 단백질 이름만 아니라 실험에서 사용한 전체 길이/DBD 절편 서열을 입력과 연결해야 한다. [Codebook 원논문](https://www.nature.com/articles/s41586-026-10798-9)

| 데이터 | 직접 확인한 내용 | 처음 사용할 용도 |
|---|---|---|
| Codebook 실제 construct | TF/Plasmid/Inserts 표에 아미노산 서열, 길이, FL/DBD 구분. TF 표 393행·insert 표 716행 | TF 이름을 실제 실험 단백질 서열에 연결 |
| MEX 대표 PPM | 236개 파일, ZIP 약 0.21MB | 모티프 예측·최근접 TF 전이의 작은 기준선 |
| MEX 전체 메타데이터 | 약 6.97MB, 35,982행; TF·실험·회차·처리·Train/Val 정보 | 독립 표본과 학습/평가 집합 구성 |
| HT-SELEX 처리 자료 | 약 42.57GB 패키지 | 초기 library와 선택 회차의 read 수로 상대 결합 학습 |
| GHT-SELEX 처리 자료 | 약 47.69GB 패키지 | 무작위 짧은 DNA와 실제 유전체 맥락의 차이 평가 |
| PBM·SMiLE·ChIP 등 | 해당 Zenodo 기록 합계 약 15.7GB | 실험법을 바꿔도 예측이 유지되는지 평가 |

파일 출처: [Codebook v2](https://codebook.ccbr.utoronto.ca/v2/index_v2.php), [단백질 서열·construct 표](https://codebook.ccbr.utoronto.ca/v2/TF_and_Plasmid_Metadata_web_2025_06_06.xlsx), [HT-SELEX 매핑 표](https://codebook.ccbr.utoronto.ca/v2/HT_SELEX_Metadata_web_2025_06_06.xlsx), [MEX v4와 다운로드 목록](https://zenodo.org/records/15667805), [HTS](https://zenodo.org/records/8327477), [GHTS](https://zenodo.org/records/8327970). 세 Zenodo 기록은 CC BY 4.0으로 확인했다.

이번에 읽은 MEX 메타데이터는 **394개 TF label, 4,161개 고유 Experiment ID, 35,982개 처리 slice 행**이다. 주논문의 단백질·실험 수와 같은 집합이 아니다. 여러 cycle, 반복, 정규화, Train/Val slice가 같은 실험에서 파생되므로 이를 수만 개의 독립 TF 정답으로 세면 안 된다. 숫자는 해당 파일의 단순 집계이며 서열 join과 모든 파일의 품질 검사가 완료됐다는 뜻은 아니다. [메타데이터 원본](https://zenodo.org/records/15667805/files/metadata_complete_dataset.tsv?download=1)

추가로 MEX 승인 TF label 236개 중 234개가 최신 Codebook의 아미노산 서열표에 이름으로 연결됐다. 이는 두 입력을 갖는 학습 데이터를 만들 수 있다는 구체적 근거다. 정확한 construct별 join과 서열 품질 검사는 아직 남아 있다.

처음에는 전체 약 106GB를 모두 받기보다, 메타데이터·서열·대표 PPM으로 기준 모델을 만들고 품질과 플랫폼 중첩이 좋은 10–30 TF의 reads를 선별하는 편이 적절하다. 이 10–30 TF는 데이터 파이프라인 검증용 파일럿이며 범용 모델의 충분한 학습 규모를 뜻하지 않는다.

## 정답과 평가에서 발견한 중요한 함정

**Codebook 2026 = 완전히 새로운 테스트셋은 아니다.** MEX v4는 2025-06-15 공개됐고, HTS/GHTS 패키지는 2023년에 공개됐다. 최신 JASPAR·HOCOMOCO에서 배운 모델이 이미 Codebook의 정답을 봤을 수 있다. JASPAR2026은 Codebook 자료를 모티프 갱신에 사용했고, HOCOMOCO14도 MEX 데이터를 포함한다. 평가 TF를 제외할 때 accession·construct·DB 버전까지 추적해야 한다. [MEX v4](https://zenodo.org/records/15667805), [JASPAR2026 논문](https://academic.oup.com/nar/article/54/D1/D184/8343514), [HOCOMOCO14 자료](https://hocomoco14.autosome.org/downloads_v14)

MEX의 PBM 자료에는 같은 array·정규화본이 Train과 Val 양쪽에 들어가는 경우가 있다. 원 저자들은 그 자료로 학습한 모티프의 자기 평가를 순위 계산에서 제외했다. 새 모델도 이 예외를 반영해야 한다. 또한 shuffled DNA나 근처 유전체 구간이라는 평가 음성을 절대 Kd가 측정된 비결합 정답으로 취급하지 않는다. 실험 실패 TF와 미관측 TF–DNA 조합도 확정 음성이 아니다. [MEX README](https://zenodo.org/records/15667805/files/README?download=1)

유용한 추가 자료는 JASPAR/HOCOMOCO의 모티프, ProBound의 상대 친화도 모형, 메틸화 상태를 함께 측정한 meSMiLE-seq다. 메틸화는 DNA 서열이 같아도 인식이 달라지는 조건을 배울 수 있다는 점에서 B 경로와 연결된다. 자료를 합칠 때 공통 TF와 원시 실험의 중복을 먼저 확인한다. [ProBound](https://www.nature.com/articles/s41587-022-01307-0), [meSMiLE-seq](https://www.nature.com/articles/s41467-026-71387-y)

## 이미 있는 모델과 아직 남아 있는 문제

| 모델 | 핵심 입력 → 출력 | 이번 연구에서의 역할 |
|---|---|---|
| FamilyCode, 2025 | 특정 TF 계열의 단백질 서열 → 상대 에너지·염기 선호도 | 작은 통계 모델이 어디까지 설명하는지 비교 |
| DeepPBS, 2024 | 단백질–DNA 복합체 구조 → DNA PPM | 구조가 일반화에 추가하는 이득 평가 |
| TransBind, 2026 | 단백질 표현 + DNA → ChIP 결합 label | 단백질 조건부 예측의 직접 선행연구 |
| TFBindFormer, 2026 preprint | 단백질·3Di 구조 표현 + DNA → 결합 label | cross-attention 자체를 신규 아이디어로 주장할 수 없는 근거 |
| NA-MPNN, 2025 preprint | 고정된 단백질–핵산 골격 → 핵산 서열 선호도 | 구조 증강 학습과 DBD 일반화를 비교할 중요한 모델 |

출처: [FamilyCode](https://academic.oup.com/nar/article/53/16/gkaf831/8242478), [DeepPBS](https://www.nature.com/articles/s41592-024-02372-w), [TransBind](https://pmc.ncbi.nlm.nih.gov/articles/PMC13145115/), [TFBindFormer 공식 코드](https://github.com/BioinfoMachineLearning/TFBindFormer), [NA-MPNN 원고](https://pmc.ncbi.nlm.nih.gov/articles/PMC12621952/).

TransBind의 주 실험 AUROC 0.9508은 690개 TF–cell label의 평균이다. 별도로 시험한 미지 TF 세 개에서는 AUROC가 0.5750–0.6287이었다. 두 실험은 평가 구성이 달라 동일 기준의 하락폭으로 해석하면 안 된다. 저자들도 일반화가 주로 계열 내 전이이며 새로운 TF 계열에 대한 보편적 일반화는 검증하지 않았다고 명시한다. 유명한 단일 성능 수치만으로 “아무 TF나 입력하면 잘 맞는다”고 볼 수 없다. [TransBind 최종 논문](https://pmc.ncbi.nlm.nih.gov/articles/PMC13145115/)

NA-MPNN은 27,546개 예측 복합체–PPM 쌍을 증강해 사용하고 단백질 40% identity cluster holdout을 적용했다. 이는 독립 TF 27,546종이 아니다. 훈련 자료 상당 부분이 TRANSFAC이므로 공개 가중치 사용과 전체 데이터 재배포·재훈련의 조건도 다르다. [NA-MPNN 원고](https://pmc.ncbi.nlm.nih.gov/articles/PMC12621952/), [공식 코드](https://github.com/baker-laboratory/NA-MPNN)

남은 기여 후보는 새로운 계열에서 유지되는 인식 규칙, 실험법의 차이를 넘는 정량 교정, 파트너·간격·메틸화에 따른 결합 변화, 그리고 세포 상태에 대한 예측을 실제 개입으로 검증하는 것이다. 각각의 신규성은 범위를 좁힌 선행연구 비교가 더 필요하다.

## 제안 방법론: 작은 모델부터 물리적 관측량까지

**1. 가장 먼저 이겨야 할 기준선.** 가장 비슷한 DBD의 실측 모티프를 옮기는 방법, 계열 평균 모티프, 가능한 계열의 FamilyCode/rCLAMPS, DNA만 사용하는 모델을 둔다. 단백질 정보가 실제로 도움이 되는지 판정하려면 DNA만의 기준선이 반드시 필요하다.

**2. 고정 단백질 표현 + 작은 DNA 인코더.** 단백질/DBD의 사전학습 표현은 한 번 계산해 보관한다. 20–100bp 정도의 실제 assay DNA를 one-hot/CNN으로 읽고, TF 표현으로 convolution을 조건화하거나 작은 cross-attention을 붙인다. 우선 학습 파라미터 5–20M 이내의 설계를 비교한다. 이는 여기서 제안한 자원 한도이며 특정 논문의 모델 크기나 2080 Ti 호환 보장값이 아니다.

출력은 우선 상대 결합 점수나 상대 에너지로 정의한다. 거대 DNA 언어 모델을 모든 oligo에 적용하거나 protein encoder 전체를 매번 학습하는 것을 필수 조건으로 두지 않는다. 예를 들어 TF 1,000개 × 300잔기 × 1,280차원 × float16 임베딩은 산술상 약 0.77GB지만, DNA 100만개 × 128위치 × 512차원을 같은 방식으로 저장하면 약 131GB다. 이것은 실제 데이터 크기가 아닌 설계 비교다.

**3. 실험이 만들어내는 측정값을 모델링.** 초기 SELEX library 분포에서 cycle별 선택과 sequencing을 거쳐 관측 count가 생기는 과정을 손실 함수에 넣는다. PBM의 fluorescence는 다른 배경·스케일·포화 특성을 가진 관측 모형으로 다룬다. 여러 TF가 같은 DNA를 인식할 수 있으므로 다른 TF의 양성 서열을 무조건 내 TF의 음성으로 삼지 않는다.

ProBound는 결합 에너지, assay 선택 과정, sequencing 관측을 연결해 likelihood를 최적화한 실제 사례다. 일반 SELEX의 상대 친화도에서 절대 Kd로 넘어가려면 기준점이 더 필요하며, Kd-seq는 input/bound/free 분획을 함께 측정한다. 이런 관측 모형을 작은 신경망과 결합하는 것은 타당한 연구 설계지만, 그 자체가 이미 알려진 접근과 어떤 차이가 있는지 검증해야 한다. [ProBound 원논문](https://www.nature.com/articles/s41587-022-01307-0), [PyProBound](https://github.com/BussemakerLab/PyProBound)

예를 들어 단일 자리·평형·경쟁자 없음이라는 단순 가정에서는 점유율이 [TF]/([TF]+Kd)다. 같은 DNA 선호 순위를 맞혀도 절대 Kd가 다르면 같은 TF 농도에서 점유율은 크게 다를 수 있다. 순위 정확도와 상태 제어에 필요한 정량성은 다른 평가 항목이다. 또한 Kd만으로 kon과 koff를 각각 정할 수 없으므로 속도 측정은 별도로 필요하다.

## 사용자의 목표와 가까운 실제 사례: KLF1

Cell 2026 연구는 시험관의 인간 KLF1 결합과 세포 내 단분자 크로마틴 상태를 비교했다. 최종 논문의 DNA library는 **11,812개 서열**이다. 2025 preprint의 15,651개 수치와 섞지 않았다. motif 주변 서열도 친화도를 약 40배 바꿀 수 있었고, 친화도·뉴클레오솜 경쟁을 포함한 모형으로 보지 않은 motif 배치를 평가했다. [최종 논문](https://doi.org/10.1016/j.cell.2025.11.008)

자료에는 결합 측정용 서열과 단분자 상태 요약이 있고, SMF raw reads는 PRJNA1197470에 공개됐다. 공식 분석 코드는 NumPy/SciPy를 이용한 적은 수의 에너지 모수와 상태 확률 계산을 포함한다. 따라서 이 연결을 공부·재현하는 데 대형 신경망 훈련이 선결 조건은 아니다. 다만 CPU 실행 시간까지 이번에 측정한 것은 아니다. [공식 코드](https://github.com/GreenleafLab/klf_manuscript_code), [데이터·방법 전문](https://pmc.ncbi.nlm.nih.gov/articles/PMC13397507/)

시험관에서는 DBD 절편, 세포에서는 전체 길이 단백질을 사용했다. K562 계열과 삽입된 서열을 사용한 결과이며 다른 KLF도 같은 자리에 결합할 수 있다. 일반 정상 조직이나 수명 제어가 검증된 것은 아니다. 이 사례의 가치는 분자 인식 → 가능한 결합 상태 → 관측한 세포 상태를 실제 데이터로 연결하는 출발점이라는 데 있다.

B 경로의 구체 후보는 알려진 TF의 상대 에너지 모형을 재현하고, TF 농도·motif 간격·경쟁 모형을 바꿨을 때 점유 확률이 어떻게 달라지는지 검증하는 것이다. 다음에는 독립적인 정상 세포의 용량·시간·개입 데이터를 확보해야 한다. 최종 성공 기준에는 전사 반응, 회복 시간, 상태 전환의 예측을 포함하며, 점유 데이터만으로 완전한 피드백을 복원했다고 주장하지 않는다.

## 평가 분할과 성공 기준

| 평가 | 알려주는 것 | 주의할 누출 |
|---|---|---|
| 같은 TF의 새 DNA | 이미 아는 TF의 서열 선택성 | 겹치는 oligo와 원시 reads |
| 새 TF | 측정하지 않은 단백질로의 전이 | isoform·construct·가까운 paralog |
| 새 DBD 군집/계열 | 인식 방식 자체의 일반화 | 전체 길이 identity만 낮은 유사 DBD |
| 새 실험법/연구실 | 관측 편향을 넘는 정량성 | 동일 원시실험의 DB 재수록 |
| 새 세포 조건·용량·시간 | 상태 모델의 외삽 | 같은 donor·batch·처리 조건 |

평가 TF와 assay는 학습 전에 동결한다. DNA 수백만 행보다 독립 TF와 실험이 신뢰구간의 단위가 되어야 한다. TF별 oligo 순위·count likelihood·상대 에너지 오차를 보고, 세포 결합 분류에서는 AUROC와 AUPRC 및 양성 비율을 함께 기록한다. 모델의 attention 그림만으로 물리적 접촉이나 제어점이라고 결론내리지 않는다.

연구가 진행될 기준은 “모델이 돌아간다”가 아니라, 독립 분할에서 강한 단순 기준선을 이기거나 실패 원인을 물리·실험적으로 설명할 수 있다는 것이다. B 경로에서는 농도·파트너·경쟁을 바꾼 관측을 예측하는지가 더 직접적인 판단 기준이다.

## 논문에서 확인한 학습 자원

| 모델 | 문헌·코드에서 확인한 설정 | 아직 확인하지 못한 것 |
|---|---|---|
| rCLAMPS | CPU 기반 계열별 추론·병렬 chain | 현재 환경의 총 실행 시간 |
| DeepPBS | RTX A4000, 50 epochs, early stopping; 공개 설정 batch 1·5-fold | 2080 Ti 실제 VRAM과 총 학습 시간 |
| NA-MPNN specificity | A100 1장, 6,000 tokens/batch, 100,000 batches | wall-clock 시간과 전체 구조 생성 비용 |
| TFBindFormer | 고정 TF 표현, 예시 20 epochs·batch 1,024 | 해당 배치의 11GB 실행 가능성과 실제 시간 |

출처: [rCLAMPS 코드](https://github.com/jlwetzel-slab/rCLAMPS), [DeepPBS 저자 보충자료](https://www.rohslab.org/_files/ugd/be55f0_8a70d2124c5d4ba5b5d25b24a887f009.pdf), [DeepPBS 설정](https://raw.githubusercontent.com/timkartar/DeepPBS/main/run/config.json), [NA-MPNN 원고](https://pmc.ncbi.nlm.nih.gov/articles/PMC12621952/), [TFBindFormer 코드](https://github.com/BioinfoMachineLearning/TFBindFormer).

2080 Ti 11GB는 작은 예측기와 고정 특징을 사용하는 설계의 출발 장비로 검토할 수 있다. FP32 Adam의 가중치·gradient·두 optimizer state만 계산하면 20M은 약 0.32GB, 650M은 약 10.4GB다. activation·attention·버퍼를 제외한 산술이므로 전체 메모리 사용량은 더 크다. 고정 표현 추출과 650M 모델 전체 미세조정은 자원 요구가 크게 다르다.

## 비용: 실제 단가와 아직 미측정인 시간을 분리하기

2026-09-08 Runpod Pods 표시 가격은 다음과 같다. 같은 시간에 처리하는 학습량은 GPU마다 다르다. [공식 가격](https://www.runpod.io/pricing)

| GPU | 메모리 | 1 GPU-hour | 50 GPU-hours |
|---|---:|---:|---:|
| RTX 4090 | 24GB | $0.74 | $37 |
| A40 | 48GB | $0.49 | $24.50 |
| A100 | 80GB | $1.59 | $79.50 |
| H100 PCIe | 80GB | $2.89 | $144.50 |

실제 견적은 다음 산식으로 갱신한다.

학습 시간 = 유효 학습쌍 수 × epochs ÷ 실측 examples/second ÷ 3,600

전체 비용 = 각 설정의 학습 시간 × 반복 횟수 × GPU 시급 + 특징 추출 + 검증 + 실패 재실행 + 저장소 + 세금

gradient accumulation을 쓰면 optimizer step과 microbatch 시간을 구별한다. negative sampling 후 실제 학습쌍 수를 사용하며, TF 수나 FASTQ read 수를 그대로 넣지 않는다.

아래는 **미측정 속도에 따른 민감도 계산**이다. 100만 유효 쌍 × 20 epochs, 검증·입출력에 30% 시간을 추가한다고 가정했다. 4090에서 이 속도가 나온다고 측정한 값이 아니다.

| 실제 속도가 이렇다면 | 학습 1회 총 시간 | 4090 1회 비용 | 5 folds × 3 seeds |
|---|---:|---:|---:|
| 200 pairs/s | 36.1h | $26.72 | $400.83 |
| 1,000 pairs/s | 7.22h | $5.34 | $80.17 |
| 2,000 pairs/s | 3.61h | $2.67 | $40.08 |

첫 탐색을 위한 **지출 상한**의 예는 4090 50 GPU-hours + 표준 네트워크 저장소 100GB 한 달 = **$44**다. 환율을 $1=1,500원으로 고정 가정하면 약 **6.6만원**이며, 성공이나 완료를 보장하는 총 연구비 견적은 아니다. 같은 방식으로 200 GPU-hours는 $155, 약 23.3만원이다. 세금·카드 수수료·추가 서비스는 제외한다. 저장소는 GPU가 꺼져 있어도 과금될 수 있다.

대규모 AF3 구조 생성, 모든 단백질–DNA 조합의 구조 증강, MD/FEP는 위 작은 예측기 학습 예산에 포함하지 않았다. 사전 계산된 표현과 구조가 있는 범위부터 비교하고, 추가 생성 비용은 별도 산정한다.

## 다음 1–2주에 할 수 있는 검증

이 일정은 작업 계획이며 이번에 실행된 연구 결과가 아니다.

B 경로를 우선한다면 KLF1의 공개 에너지·상태 확률 모형을 첫 재현 대상으로 선택할 수 있다. 기존 측정값으로 motif 배치와 뉴클레오솜 경쟁의 예측을 재현하고, 농도·전사·시간 변화 중 어떤 관측이 추가로 필요한지 평가한다. 아래의 A 경로 모델 학습을 모두 마칠 필요는 없다.

1. 메타데이터와 단백질 서열을 연결하고 독립 TF·DBD 군집·실험을 동결한다. 모티프 최근접 전이와 DNA만의 기준선을 준비한다.
2. 10–30 TF의 선별 자료로 read 처리·관측 모형·모델 하나를 재현한다. 전체 데이터로 확대하기 전 단계다.
3. 단백질 표현을 고정한 작은 조건부 모델을 비교한다. 100 step warmup 뒤 500 step 처리량과 peak VRAM을 실제 측정한다.
4. 실제 평가까지 한 epoch를 실행해 비용 산식을 갱신한다. 모델 크기·TF 분할·seed를 무한히 늘리기 전에 사용 상한을 정한다.
5. 범용 TF 인식 연구의 기여가 충분한지, KLF1 같은 정량 상태 모델을 정상 세포 데이터로 확장하는 편이 목적에 더 가까운지 판단한다.

현재 확보한 것은 논문·코드·데이터의 연결 관계, 소량 파일 검사, 방법 비교와 조건부 비용 산식이다. 아직 모델 설치·훈련·클라우드 지출이나 새로운 생물학적 발견이 이루어진 것은 아니다.
