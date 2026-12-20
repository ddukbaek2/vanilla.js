//==============================================================================
// 툰 후처리의 옛 이름. (graphics3d/postprocessstack.js 의 PostProcessStack, ToneMapping 을 옛 이름으로 낸다)
// - ToonPostProcess, ToonToneMapping 은 새 이름과 같은 객체다. (instanceof, 정적 함수, 곡선 값이 모두 같다)
// - readCubeColorLookup, readStripColorLookup 은 이름이 그대로라 같은 함수를 낸다.
// - 이 모듈 길로 부르던 코드가 그대로 돌게 남겨 둔다. 새 코드는 엔진 진입점의 PostProcessStack, ToneMapping 을 쓴다.
//==============================================================================
export { PostProcessStack as ToonPostProcess, ToneMapping as ToonToneMapping, readCubeColorLookup, readStripColorLookup } from "../postprocessstack.js";
