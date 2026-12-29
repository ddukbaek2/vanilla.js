//==============================================================================
// 개발자 도구의 판이 받는 누름과 뗌의 시험. (node tests/misc/devtoolstouch.test.mjs)
// - 한 프레임 안에 눌렀다 뗀 제목 줄은 끌기로 남지 않는다. (다음 프레임의 움직임에 판이 따라오지 않는다)
// - 러스트 판 짝: src/misc/devtools.rs 의 press_and_release_in_one_frame_ends_the_drag.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { InputManager } from "../../src/core/inputmanager.js";
import { Vector2 } from "../../src/base/vector2.js";
import { DevTools } from "../../src/misc/devtools.js";

const inputManager = new InputManager();
const graphic = { setForceGizmosVisible() {} };
const viewManager = { getCanvasNativeSize: () => Vector2.create(1280, 720) };
const engine = { getInputManager: () => inputManager, getGraphic: () => graphic, getViewManager: () => viewManager };
const devTools = new DevTools();
devTools.setEngine(engine);
devTools.setVisible(true);
check(devTools.isVisible(), "판이 보여야 함");

// 한 프레임의 입력을 정하고 갱신한다.
function tickWithTouch(isPressed, isReleased, isMoved, x, y) {
	inputManager.setTouchPressed(isPressed);
	inputManager.setTouchReleased(isReleased);
	inputManager.setTouchMoved(isMoved);
	inputManager.setCanvasNativeInputPosition(Vector2.create(x, y));
	devTools.tick(1 / 60);
}

// 판의 자리를 글로 읽는다.
function readPanelPosition() {
	const panelRect = devTools.getPanelRect();
	return `${panelRect.position.x}, ${panelRect.position.y}`;
}

const firstRect = devTools.getPanelRect().clone();
const titleX = firstRect.position.x + firstRect.size.x * 0.5;
const titleY = firstRect.position.y + 14;

// 누른 채 움직이면 끌린다.
tickWithTouch(true, false, false, titleX, titleY);
tickWithTouch(false, false, true, titleX + 20, titleY + 10);
checkEqual(readPanelPosition(), `${firstRect.position.x + 20}, ${firstRect.position.y + 10}`, "누른 채 움직이면 판이 끌림");
tickWithTouch(false, true, false, titleX + 20, titleY + 10);

// 한 프레임 안에 누르고 떼면 끌기가 끝나 있다.
tickWithTouch(true, true, false, titleX + 20, titleY + 10);
tickWithTouch(false, false, true, titleX + 70, titleY + 60);
checkEqual(readPanelPosition(), `${firstRect.position.x + 20}, ${firstRect.position.y + 10}`, "한 프레임 안에 눌렀다 뗀 뒤에는 판이 따라오지 않음");
finish("개발자 도구의 누름과 뗌");
