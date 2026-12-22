//==============================================================================
// 툰 그리기 줄의 옛 이름. (graphics3d/drawqueue3d.js 의 DrawQueue3D, DrawItem3D, DrawStage3D 를 옛 이름으로 낸다)
// - ToonDrawQueue, ToonDrawItem, ToonDrawStage 는 새 이름과 같은 객체다. (instanceof, 정적 칸, 단계 값이 모두 같다)
// - 이 모듈 길로 부르던 코드가 그대로 돌게 남겨 둔다. 새 코드는 엔진 진입점의 DrawQueue3D, DrawItem3D, DrawStage3D 를 쓴다.
//==============================================================================
export { DrawQueue3D as ToonDrawQueue, DrawItem3D as ToonDrawItem, DrawStage3D as ToonDrawStage } from "../drawqueue3d.js";
