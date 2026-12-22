//==============================================================================
// BoxShadow 값, 그리는 사각형, 문서 저장 시험. (node tests/core/boxshadow.test.mjs)
// - 러스트 판 짝: src/core/component/boxshadow.rs 의 tests::default_and_invalid_values, spread_corner_radius_follows_css, src/core/graphic.rs 의 gl_tests::box_shadow_draws_same_scene(그리는 사각형), src/ui/uidocument.rs 의 box_shadow_round_trip.
// - 화면은 tests/core/boxshadowchrome.test.mjs 가 크롬 CSS box-shadow 와 견준다.
//==============================================================================
import * as Engine from "../../import.js";
import { checkEqual, finish } from "../testcheck.mjs";

const { BoxShadow, Color, Rect, UIDocument, Vector2, WorldNode } = Engine;

// 처음 값. (검정 알파 0.5, 밀기 (0, 4), 흐림 8, 번짐 0, 모서리 0)
const node = new WorldNode();
node.setContentSize(Vector2.create(100, 60));
const boxShadow = node.addComponent(BoxShadow);
checkEqual(boxShadow.getComponentType(), "BoxShadow", "컴포넌트 이름");
checkEqual([boxShadow.getColor().red, boxShadow.getColor().green, boxShadow.getColor().blue, boxShadow.getColor().alpha].join(","), "0,0,0,0.5", "처음 색");
checkEqual([boxShadow.getOffset().x, boxShadow.getOffset().y].join(","), "0,4", "처음 밀기");
checkEqual(boxShadow.getBlurRadius(), 8, "처음 흐림");
checkEqual(boxShadow.getSpreadRadius(), 0, "처음 번짐");
checkEqual(boxShadow.getRoundSize(), 0, "처음 모서리");
checkEqual(boxShadow.isDrawnInsideContent(), false, "내용 영역 밖에도 그린다");

// 받지 않는 값. (흐림 음수는 0, 유한한 수가 아니면 무시, 밀기는 값을 옮겨 적는다)
boxShadow.setBlurRadius(-3);
checkEqual(boxShadow.getBlurRadius(), 0, "음수 흐림은 0");
boxShadow.setBlurRadius(Number.NaN);
boxShadow.setSpreadRadius(Number.POSITIVE_INFINITY);
checkEqual(boxShadow.getBlurRadius(), 0, "NaN 흐림은 무시");
checkEqual(boxShadow.getSpreadRadius(), 0, "무한 번짐은 무시");
const offset = Vector2.create(3, -2);
boxShadow.setOffset(offset);
offset.x = 99;
checkEqual(boxShadow.getOffset().x, 3, "밀기는 옮겨 적은 값");
boxShadow.getOffset().y = 99;
checkEqual(boxShadow.getOffset().y, -2, "밀기 반환은 복제본");
boxShadow.setColor(null);
checkEqual(boxShadow.getColor().alpha, 0, "null 색은 투명");
boxShadow.setColor("#336699");
checkEqual(boxShadow.getColor().toHEXString(), "#336699", "글 색");

// 그리는 사각형. (번진 꼴을 밀고 3 시그마 + 1 만큼 넓힌다, 흐림 10 이면 시그마 5, 넓힘 16)
boxShadow.setBlurRadius(10);
boxShadow.setSpreadRadius(4);
const drawnRect = Rect.zero();
checkEqual(boxShadow.calculateDrawnRect(drawnRect), true, "그리는 사각형을 안다");
checkEqual([drawnRect.position.x, drawnRect.position.y, drawnRect.size.x, drawnRect.size.y].join(","), "-17,-22,140,100", "그리는 사각형");
boxShadow.setSpreadRadius(-50);
boxShadow.calculateDrawnRect(drawnRect);
checkEqual([drawnRect.size.x, drawnRect.size.y].join(","), "0,0", "꼴이 없어지면 빈 사각형");

// 문서 저장. (반사로 다섯 값을 적고 읽는다)
const rootNode = new WorldNode();
rootNode.setName("Root");
const cardNode = new WorldNode();
cardNode.setName("Card");
cardNode.setContentSize(Vector2.create(120, 80));
const savedShadow = cardNode.addComponent(BoxShadow);
savedShadow.setColor(new Color(0.1, 0.2, 0.3, 0.6));
savedShadow.setOffset(Vector2.create(2, 6));
savedShadow.setBlurRadius(12);
savedShadow.setSpreadRadius(-1.5);
savedShadow.setRoundSize(10);
rootNode.addChild(cardNode);
const uiDocument = new UIDocument();
const jsonText = uiDocument.toJsonText(rootNode);
const componentData = JSON.parse(jsonText).root.children[0].components[0];
checkEqual(JSON.stringify(componentData), "{\"Color\":[0.1,0.2,0.3,0.6],\"Offset\":[2,6],\"BlurRadius\":12,\"SpreadRadius\":-1.5,\"RoundSize\":10,\"GizmoVisible\":false,\"Enable\":true,\"ComponentType\":\"BoxShadow\",\"type\":\"BoxShadow\"}", "적은 값");
const restoredRootNode = uiDocument.fromJsonText(jsonText);
const restoredShadow = UIDocument.findNodeByPath(restoredRootNode, "/Card").getComponent(BoxShadow);
checkEqual([restoredShadow.getOffset().x, restoredShadow.getOffset().y, restoredShadow.getBlurRadius(), restoredShadow.getSpreadRadius(), restoredShadow.getRoundSize()].join(","), "2,6,12,-1.5,10", "읽은 값");
checkEqual(restoredShadow.getColor().alpha, 0.6, "읽은 색");
checkEqual(uiDocument.toJsonText(restoredRootNode), jsonText, "다시 적은 글이 같다");

finish("boxshadow");
