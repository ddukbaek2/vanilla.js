//==============================================================================
// 툰 화면 공간 바깥선의 옛 이름. (graphics3d/screenoutline.js 의 ScreenOutline, OutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID 를 옛 이름으로 낸다)
// - ToonScreenOutline, ToonOutlineWidthUnit, TOON_SCREEN_OUTLINE_MAXIMUM_LINE_ID 는 새 이름과 같은 객체와 값이다. (instanceof, 정적 함수, 단위 값이 모두 같다)
// - readJumpFloodSteps 는 이름이 그대로라 같은 함수를 낸다.
// - 이 모듈 길로 부르던 코드가 그대로 돌게 남겨 둔다. 새 코드는 엔진 진입점의 ScreenOutline, OutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID 를 쓴다.
//==============================================================================
export { ScreenOutline as ToonScreenOutline, OutlineWidthUnit as ToonOutlineWidthUnit, SCREEN_OUTLINE_MAXIMUM_LINE_ID as TOON_SCREEN_OUTLINE_MAXIMUM_LINE_ID, readJumpFloodSteps } from "../screenoutline.js";
