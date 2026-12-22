//==============================================================================
// 선형 그러데이션 값과 Paint 그러데이션 문서 저장 시험. (node tests/base/lineargradient.test.mjs)
// - 러스트 판 짝: src/base/lineargradient.rs 의 color_stops_keep_order_and_clamp, color_at_matches_canvas_interpolation,
//   invalid_values_are_ignored, src/ui/uidocument.rs 의 paint_linear_gradient_round_trip.
// - 색 멈춤은 자리 차례, 같은 자리는 넣은 차례다. (Canvas2D addColorStop) 멈춤 사이는 알파를 곱하지 않고 곧게 섞는다.
//==============================================================================
import * as Engine from "../../import.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

const { LinearGradient, Color, UIDocument, WorldNode, Paint, Sprite } = Engine;

function getColorList(color) {
	return [color.red, color.green, color.blue, color.alpha];
}

// 두 색 그러데이션. (처음 각도 180, 멈춤 0 과 1)
const twoColorGradient = LinearGradient.create("#ff0000", "#0000ff");
checkEqual(twoColorGradient.getAngle(), 180, "처음 각도");
checkEqual(twoColorGradient.getColorStopCount(), 2, "두 색 멈춤 수");
checkEqual(twoColorGradient.getColorStopOffset(0), 0, "시작 자리");
checkEqual(twoColorGradient.getColorStopOffset(1), 1, "끝 자리");
checkNear(getColorList(twoColorGradient.getColorAt(0.5)), [0.5, 0, 0.5, 1], 1e-12, "가운데 색");
checkNear(getColorList(twoColorGradient.getColorAt(-1)), [1, 0, 0, 1], 0, "시작 앞은 시작 색");
checkNear(getColorList(twoColorGradient.getColorAt(2)), [0, 0, 1, 1], 0, "끝 뒤는 끝 색");
checkEqual(LinearGradient.create("#000000", "#ffffff", 90).getAngle(), 90, "각도를 준 두 색");

// 멈춤 차례와 자르기. (자리 차례, 같은 자리는 넣은 차례, 0 ~ 1 밖은 자른다)
const orderedGradient = new LinearGradient();
orderedGradient.addColorStop(0.8, "#000000");
orderedGradient.addColorStop(0.2, "#ff0000");
orderedGradient.addColorStop(0.5, "#00ff00");
orderedGradient.addColorStop(0.5, "#0000ff");
orderedGradient.addColorStop(-1, "#ffffff");
orderedGradient.addColorStop(3, new Color(1, 1, 0, 0.5));
checkEqual([0, 1, 2, 3, 4, 5].map((index) => orderedGradient.getColorStopOffset(index)).join(","), "0,0.2,0.5,0.5,0.8,1", "멈춤 자리 차례");
checkEqual(orderedGradient.getColorStopColor(2).toHEXString(), "#00ff00", "같은 자리 앞 멈춤");
checkEqual(orderedGradient.getColorStopColor(3).toHEXString(), "#0000ff", "같은 자리 뒤 멈춤");
// 같은 자리면 뒤 멈춤의 색. (그 자리에서 색이 끊어진다)
checkNear(getColorList(orderedGradient.getColorAt(0.5)), [0, 0, 1, 1], 0, "끊어지는 자리의 색");
checkNear(getColorList(orderedGradient.getColorAt(0.35)), [0.5, 0.5, 0, 1], 1e-12, "두 멈춤 사이");
// 알파를 곱하지 않고 섞는다. (0.8 의 검정과 1 의 반투명 노랑 가운데)
checkNear(getColorList(orderedGradient.getColorAt(0.9)), [0.5, 0.5, 0, 0.75], 1e-12, "알파를 곱하지 않고 섞기");

// 받지 않는 값. (수가 아닌 자리와 각도, 색이 아닌 값은 무시, null 색은 투명)
const invalidGradient = new LinearGradient();
invalidGradient.addColorStop(Number.NaN, "#ffffff");
invalidGradient.addColorStop(0.5, 123);
invalidGradient.setAngle(Number.NaN);
checkEqual(invalidGradient.getColorStopCount(), 0, "받지 않은 멈춤");
checkEqual(invalidGradient.getAngle(), 180, "받지 않은 각도");
checkNear(getColorList(invalidGradient.getColorAt(0.5)), [0, 0, 0, 0], 0, "멈춤이 없으면 투명");
invalidGradient.addColorStop(0.25, null);
checkNear(getColorList(invalidGradient.getColorStopColor(0)), [0, 0, 0, 0], 0, "null 색은 투명");
checkEqual(invalidGradient.getColorStopOffset(5), 0, "밖의 번호 자리");
checkNear(getColorList(invalidGradient.getColorStopColor(5)), [0, 0, 0, 0], 0, "밖의 번호 색");
invalidGradient.clearColorStops();
checkEqual(invalidGradient.getColorStopCount(), 0, "멈춤 지우기");

// Paint 와 Sprite 의 그러데이션. (처음 null, null 로 지우고, 그러데이션이 아닌 값은 무시한다)
const paint = new Paint();
checkEqual(paint.getLinearGradient(), null, "Paint 처음 그러데이션");
paint.setLinearGradient(twoColorGradient);
checkEqual(paint.getLinearGradient(), twoColorGradient, "Paint 그러데이션");
paint.setLinearGradient("#ffffff");
checkEqual(paint.getLinearGradient(), twoColorGradient, "그러데이션이 아닌 값은 무시");
paint.setLinearGradient(null);
checkEqual(paint.getLinearGradient(), null, "null 로 지우기");

// 문서 저장과 읽기. (그러데이션이 있을 때만 linearGradient 칸을 적는다)
const uiDocument = new UIDocument();
const rootNode = new WorldNode();
rootNode.setName("Root");
const panelNode = new WorldNode();
panelNode.setName("Panel");
rootNode.addChild(panelNode);
const panelPaint = panelNode.addComponent(Paint);
const savedGradient = new LinearGradient();
savedGradient.setAngle(45);
savedGradient.addColorStop(0, new Color(1, 0, 0, 1));
savedGradient.addColorStop(0.25, new Color(0, 1, 0, 0.5));
savedGradient.addColorStop(1, new Color(0, 0, 1, 1));
panelPaint.setLinearGradient(savedGradient);
panelPaint.setRoundSize(12);
const plainNode = new WorldNode();
plainNode.setName("Plain");
rootNode.addChild(plainNode);
plainNode.addComponent(Paint);
const spriteNode = new WorldNode();
spriteNode.setName("Sprite");
rootNode.addChild(spriteNode);
const sprite = spriteNode.addComponent(Sprite);
sprite.setLinearGradient(LinearGradient.create("#000000", "#ffffff", 270));
const jsonText = uiDocument.toJsonText(rootNode);
const documentData = JSON.parse(jsonText).root;
const panelData = documentData.children[0].components[0];
checkEqual(JSON.stringify(panelData.linearGradient), JSON.stringify({ angle: 45, colorStops: [[0, 1, 0, 0, 1], [0.25, 0, 1, 0, 0.5], [1, 0, 0, 1, 1]] }), "Paint 그러데이션 칸");
checkEqual(documentData.children[1].components[0].linearGradient, undefined, "그러데이션이 없으면 칸이 없다");
checkEqual(JSON.stringify(documentData.children[2].components[0].linearGradient), JSON.stringify({ angle: 270, colorStops: [[0, 0, 0, 0, 1], [1, 1, 1, 1, 1]] }), "Sprite 그러데이션 칸");
const restoredRootNode = uiDocument.fromJsonText(jsonText);
const restoredGradient = UIDocument.findNodeByPath(restoredRootNode, "/Panel").getComponent(Paint).getLinearGradient();
check(restoredGradient instanceof LinearGradient, "읽은 Paint 그러데이션");
checkEqual(restoredGradient.getAngle(), 45, "읽은 각도");
checkEqual(restoredGradient.getColorStopCount(), 3, "읽은 멈춤 수");
checkNear(getColorList(restoredGradient.getColorStopColor(1)), [0, 1, 0, 0.5], 0, "읽은 멈춤 색");
checkEqual(UIDocument.findNodeByPath(restoredRootNode, "/Plain").getComponent(Paint).getLinearGradient(), null, "그러데이션 없는 Paint");
checkEqual(UIDocument.findNodeByPath(restoredRootNode, "/Sprite").getComponent(Sprite).getLinearGradient().getAngle(), 270, "읽은 Sprite 그러데이션");
checkEqual(uiDocument.toJsonText(restoredRootNode), jsonText, "다시 적은 글이 같다");

finish("lineargradient");
