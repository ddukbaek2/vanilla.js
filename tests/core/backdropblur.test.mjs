//==============================================================================
// BackdropBlur 값, 줄이는 단계 셈, 문서 저장 시험. (node tests/core/backdropblur.test.mjs)
// - 러스트 판 짝: src/core/component/backdropblur.rs 의 tests::default_and_invalid_values, src/core/backdropblurrenderer.rs 의 tests::step_count_and_levels_follow_skia,
//   src/ui/uidocument.rs 의 backdrop_blur_round_trip.
// - 화면은 tests/core/backdropblurchrome.test.mjs 가 크롬 CSS backdrop-filter 와 견준다.
//==============================================================================
import * as Engine from "../../import.js";
import { checkEqual, finish } from "../testcheck.mjs";
import { calculateBackdropBlurStepCount, describeBackdropBlurLevel } from "../../src/core/graphic/backdropblurrenderer.js";

const { BackdropBlur, Color, UIDocument, Vector2, WorldNode } = Engine;

// 처음 값. (시그마 10, 모서리 0, 대신 칠할 색 투명)
const node = new WorldNode();
node.setContentSize(Vector2.create(100, 60));
const backdropBlur = node.addComponent(BackdropBlur);
checkEqual(backdropBlur.getComponentType(), "BackdropBlur", "컴포넌트 이름");
checkEqual(backdropBlur.getBlurSigma(), 10, "처음 시그마");
checkEqual(backdropBlur.getRoundSize(), 0, "처음 모서리");
checkEqual(backdropBlur.getFallbackColor().alpha, 0, "처음 대신 칠할 색은 투명");
checkEqual(backdropBlur.isDrawnInsideContent(), true, "내용 영역 안에서만 그린다");

// 받지 않는 값. (음수 시그마는 0, 유한한 수가 아니면 무시)
backdropBlur.setBlurSigma(-3);
checkEqual(backdropBlur.getBlurSigma(), 0, "음수 시그마는 0");
backdropBlur.setBlurSigma(12);
backdropBlur.setBlurSigma(Number.NaN);
backdropBlur.setBlurSigma(Number.POSITIVE_INFINITY);
checkEqual(backdropBlur.getBlurSigma(), 12, "NaN, 무한 시그마는 무시");
backdropBlur.setFallbackColor("#336699");
checkEqual(backdropBlur.getFallbackColor().toHEXString(), "#336699", "글 색");
backdropBlur.setFallbackColor(null);
checkEqual(backdropBlur.getFallbackColor().alpha, 0, "null 색은 투명");

// 줄이는 단계 수. (스키아 downscale_step_count(4 / 시그마), 해상도 배율이 더 작으면 그것)
const stepCountList = [[2, 1], [4, 1], [4.2, 1], [6, 1], [8.5, 1], [9, 1], [12, 1], [24, 1], [40, 1], [2, 0.5], [2, 0.3], [6, 0.25], [100, 1]].map(([sigma, resolutionScale]) => calculateBackdropBlurStepCount(sigma, resolutionScale));
checkEqual(stepCountList.join(","), "0,0,1,1,1,2,2,3,4,1,2,2,5", "줄이는 단계 수");

// 단계 칸. ([크기, offset, scale], 가운데 단계는 덧댄 2P + 2, 마지막은 2 x ceil(길이 x 2^-단계 / 2) 가 영역을 채운다)
const level = [0, 0, 0];
const levelTextList = [];
for (const [length, stepCount, stepIndex] of [[90, 0, 0], [90, 1, 1], [90, 2, 1], [90, 2, 2], [136, 4, 3], [136, 4, 4], [80, 4, 4], [1, 2, 1], [1, 2, 2]]) {
	describeBackdropBlurLevel(length, stepCount, stepIndex, level);
	levelTextList.push(level.join(" "));
}
checkEqual(levelTextList.join(","), "90 0 1,46 0 1.9565217391304348,48 -3 2,24 0 3.75,20 -12 8,10 0 13.6,6 0 13.333333333333334,4 -3.5 2,2 0 0.5", "단계 칸");

// 문서 저장. (반사로 세 값을 적고 읽는다)
const rootNode = new WorldNode();
rootNode.setName("Root");
const glassNode = new WorldNode();
glassNode.setName("Glass");
glassNode.setContentSize(Vector2.create(120, 80));
const savedBlur = glassNode.addComponent(BackdropBlur);
savedBlur.setBlurSigma(16);
savedBlur.setRoundSize(12);
savedBlur.setFallbackColor(new Color(0.9, 0.9, 0.95, 0.8));
rootNode.addChild(glassNode);
const uiDocument = new UIDocument();
const jsonText = uiDocument.toJsonText(rootNode);
const componentData = JSON.parse(jsonText).root.children[0].components[0];
checkEqual(JSON.stringify(componentData), "{\"BlurSigma\":16,\"RoundSize\":12,\"FallbackColor\":[0.9,0.9,0.95,0.8],\"GizmoVisible\":false,\"Enable\":true,\"ComponentType\":\"BackdropBlur\",\"type\":\"BackdropBlur\"}", "적은 값");
const restoredRootNode = uiDocument.fromJsonText(jsonText);
const restoredBlur = UIDocument.findNodeByPath(restoredRootNode, "/Glass").getComponent(BackdropBlur);
checkEqual([restoredBlur.getBlurSigma(), restoredBlur.getRoundSize(), restoredBlur.getFallbackColor().alpha].join(","), "16,12,0.8", "읽은 값");
checkEqual(uiDocument.toJsonText(restoredRootNode), jsonText, "다시 적은 글이 같다");

finish("backdropblur");
