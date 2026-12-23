//==============================================================================
// PBR 재질의 옛 이름. (graphics3d/litmaterial.js 의 LitMaterial 을 옛 이름으로 낸다)
// - Material 은 LitMaterial 과 같은 클래스다. (옛 생성자 new Material(webGL2RenderingContext, shaderProgram), createFromDescription, instanceof 가 모두 그대로 돈다)
// - 이 모듈 길로 부르던 코드가 그대로 돌게 남겨 둔다. 새 코드는 LitMaterial 을 쓴다. 다음 판부터 Material 은 모든 재질의 바탕(지금 이름 MaterialBase)의 이름이 된다.
//==============================================================================
export { LitMaterial as Material } from "./litmaterial.js";
