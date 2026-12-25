//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { CullMode, MaterialBase } from "../materialbase.js";


/**
 * @example <caption>표면 조각으로 줄무늬를 넣고 텍스처와 유니폼을 그리기마다 넘기기</caption>
 * import { ToonRenderer, ToonMaterial, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const material = new ToonMaterial({
 * 	name: "stripe",
 * 	uniformChunk: "uniform sampler2D stripeTexture;\nuniform float stripeShift;\n",
 * 	surfaceChunk: `void applySurface(inout ToonSurface surface) {
 * 		float stripe = texture(stripeTexture, vec2(surface.localPosition.y * 4.0 + stripeShift, 0.5)).r;
 * 		surface.baseColor *= mix(0.5, 1.0, stripe);
 * 	}`,
 * });
 * const stripeTexture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) }, { isMipmapped: false, isColorData: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#80c0e0", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), {
 * 	material: material,
 * 	textures: { stripeTexture: stripeTexture },
 * 	onBeforeDraw: (program, context) => context.uniform1f(program.getUniformLocation("stripeShift"), 0.25),
 * });
 * renderer.endFrame();
 * @exampleImage toon-material.webp
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
/**
 * 섞는 방식. (alpha 는 곧은 알파 SRC_ALPHA, premultiplied 는 미리 곱한 알파 ONE, additive 는 더하기 ONE, ONE)
 * @example <caption>빛나는 고리를 더하기로 섞기</caption>
 * import { ToonRenderer, ToonBlendMode, MeshBuilder, createTorusGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createTorusGeometry(0.5, 0.05, 8, 32), Matrix4.createIdentity(), "#40c0ff", { glow: 1, isUnlit: true, hasOutline: false });
 * const ringMesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(ringMesh, Matrix4.createIdentity(), { blendMode: ToonBlendMode.additive, alpha: 0.8 });
 * renderer.endFrame();
 */
export const ToonBlendMode = System.Object.freeze({
	alpha: "alpha", // 곧은 알파. (SRC_ALPHA, ONE_MINUS_SRC_ALPHA)
	premultiplied: "premultiplied", // 미리 곱한 알파. (ONE, ONE_MINUS_SRC_ALPHA)
	additive: "additive", // 더하기. (ONE, ONE)
});

/**
 * 매트캡을 섞는 방식. (multiply 는 색에 곱함, add 는 색에 더함, 유니티 툰 셰이더의 MatCap 섞기와 같다)
 * @example <caption>매트캡을 더해 금속 빛 내기</caption>
 * import { ToonRenderer, ToonMatcapBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([40, 40, 48, 255, 255, 255, 255, 255, 40, 40, 48, 255, 120, 120, 140, 255]) }, { isMipmapped: false, isRepeated: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#c0a060", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { matcapTexture: matcapTexture, matcapStrength: 0.6, matcapBlend: ToonMatcapBlend.add });
 * renderer.endFrame();
 */
export const ToonMatcapBlend = System.Object.freeze({
	multiply: "multiply", // 색에 곱한다.
	add: "add", // 색에 더한다.
});

/**
 * 그늘 색 텍스처를 쓰는 방식. (multiply 는 그늘 쪽 바탕색에 텍셀을 곱함, replace 는 그늘 쪽 바탕색을 텍셀로 바꿈)
 * multiply 는 길티기어 Xrd 의 틴트 텍스처(그늘에서 얼마나 어두워지는지), replace 는 유니티 툰 셰이더의 1st Shade Map 과 lilToon 의 그늘 색 텍스처(그늘 색을 그림으로) 꼴이다.
 * replace 로 유니티 툰 셰이더처럼 쓰려면 그늘 램프의 그늘 단 색을 밝게 두어 텍스처 색이 그대로 보이게 한다.
 * @example <caption>그늘 쪽만 붉은 기를 곱하기</caption>
 * import { ToonRenderer, ToonShadeColorBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const shadeColorTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([230, 150, 170, 255]) }, { isMipmapped: false });
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { shadeColorTexture: shadeColorTexture, shadeColorBlend: ToonShadeColorBlend.multiply });
 * renderer.endFrame();
 * renderer.deleteTexture(shadeColorTexture);
 */
export const ToonShadeColorBlend = System.Object.freeze({
	multiply: "multiply", // 그늘 쪽 바탕색에 텍셀을 곱한다.
	replace: "replace", // 그늘 쪽 바탕색을 텍셀로 바꾼다.
});

/**
 * 바깥선 껍데기에 바탕색을 섞는 방식. (그리기 꼴 outlineBaseColorMode, 몫은 outlineBaseColorBlend, 바탕색은 껍데기의 꼭짓점 색 x 바탕 텍스처 x 틴트)
 * multiply 는 바깥선 색에 mix(1, 바탕색, 몫) 을 곱한다. (유니티 툰 셰이더의 Blend Base Color to Outline, 바탕색이 어두운 자리는 선도 어둡다)
 * replace 는 바깥선 색을 바탕색 x outlineBaseColorScale 쪽으로 몫만큼 섞는다. (바탕색을 어둡게 한 색 선, 배 0.42 같은 값)
 * https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/Outline.html "Outline color can be set directly or blended with the character's base colors."
 * @example <caption>바탕색을 0.42 배로 어둡게 한 색 선</caption>
 * import { ToonRenderer, ToonOutlineBaseColorMode, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#e08060", { outlineWidth: 0.03 });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { outlineBaseColorBlend: 1, outlineBaseColorMode: ToonOutlineBaseColorMode.replace, outlineBaseColorScale: 0.42 });
 * renderer.endFrame();
 */
export const ToonOutlineBaseColorMode = System.Object.freeze({
	multiply: "multiply", // 바깥선 색에 mix(1, 바탕색, 몫) 을 곱한다. (기본)
	replace: "replace", // 바깥선 색을 바탕색 x 배 쪽으로 몫만큼 섞는다.
});

/**
 * 디졸브가 녹는 차례를 읽는 곳. (그리기 꼴 dissolveMode, 진행은 dissolveAmount, 값이 진행보다 작은 곳부터 녹는다)
 * mask 는 컨트롤 텍스처(controlTexture)의 A, uv 는 텍스처 좌표를 dissolveOrigin 에서 dissolveDirection 쪽으로 잰 몫, position 은 모형의 처음 자리(모프와 뼈대를 걸기 전)로 잰 몫이다.
 * lilToon Dissolve (https://lilxyzw.github.io/lilToon/ja_JP/advanced/dissolve.html) "出現・退場アニメーションや変身エフェクト、部分的に溶ける表現"
 * @example <caption>아래부터 위로 반쯤 녹은 모형</caption>
 * import { ToonRenderer, ToonDissolveMode, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#e08060");
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.5, dissolveOrigin: [0, -0.5, 0], dissolveDirection: [0, 1, 0], dissolveNoiseStrength: 0.2 });
 * renderer.endFrame();
 */
export const ToonDissolveMode = System.Object.freeze({
	none: "none", // 끔. (기본)
	mask: "mask", // 컨트롤 텍스처의 A.
	uv: "uv", // 텍스처 좌표.
	position: "position", // 모형의 처음 자리.
});

/**
 * 해 방향 덮기(그리기 꼴 sunDirectionOverride)의 방향을 읽는 공간. (object 는 모형 행렬, view 는 카메라, world 는 월드 그대로)
 * object 는 모형이 돌면 빛도 같이 돌아 모형의 같은 쪽이 늘 밝고, view 는 카메라가 돌아도 화면의 같은 쪽이 밝다. (lilToon 의 オブジェクトの向きに追従, 길티기어 Xrd 의 캐릭터마다 빛 방향)
 * @example <caption>모형을 돌려도 모형의 왼쪽 위가 밝게</caption>
 * import { ToonRenderer, ToonSunDirectionSpace, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createRotationY(1.2), { sunDirectionOverride: [1, -1, -0.5], sunDirectionSpace: ToonSunDirectionSpace.object });
 * renderer.endFrame();
 */
export const ToonSunDirectionSpace = System.Object.freeze({
	object: "object", // 모형 행렬의 3x3 을 곱한다. (기본)
	view: "view", // 보기 회전의 역(전치)을 곱한다. (카메라 공간의 방향)
	world: "world", // 월드 방향 그대로.
});

/**
 * 해 방향 덮기를 장면 해 방향과 합치는 방식. (replace 는 덮은 방향으로 바꿈, add 는 장면 해 방향에 더해 정규화)
 * replace 는 유니티 툰 셰이더의 내장 빛 방향(_Is_BLD), add 는 lilToon 의 ライト方向のオーバーライド 꼴이다.
 * @example <caption>장면 해에 위쪽 빛을 조금 더하기</caption>
 * import { ToonRenderer, ToonSunDirectionSpace, ToonSunDirectionBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { sunDirectionOverride: [0, -0.5, 0], sunDirectionSpace: ToonSunDirectionSpace.world, sunDirectionBlend: ToonSunDirectionBlend.add });
 * renderer.endFrame();
 */
export const ToonSunDirectionBlend = System.Object.freeze({
	replace: "replace", // 덮은 방향으로 바꾼다. (기본)
	add: "add", // 장면 해 방향(길이 1)에 덮은 방향(준 길이가 무게)을 더해 정규화한다.
});

/**
 * 꼭짓점 무늬 칸(vertexDetail, vec4)의 채널. (그리기 꼴 vertexShadeOffsetChannel, vertexDiffuseChannel 이 고른다)
 * @example <caption>무늬 칸 x 로 그늘 문턱을 옮기고 y 로 확산 세기를 줄이기</caption>
 * import { ToonRenderer, ToonVertexDetailChannel, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createIdentity(), "#f0d8c8", { detail: [0.7, 0.4, 0, 0] });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { vertexShadeOffsetChannel: ToonVertexDetailChannel.x, vertexDiffuseChannel: ToonVertexDetailChannel.y });
 * renderer.endFrame();
 */
export const ToonVertexDetailChannel = System.Object.freeze({
	x: "x", // 무늬 칸 첫째. (GLB 의 vertexColorUsage detail 이면 COLOR_0 의 R)
	y: "y", // 둘째. (G)
	z: "z", // 셋째. (B)
	w: "w", // 넷째. (A)
});

/**
 * 인스턴스 버퍼의 쓰임. (static 은 한 번 올리고 오래 그림, dynamic 은 자주 고침)
 * @example <caption>매 프레임 고칠 인스턴스 버퍼 짓기</caption>
 * import { ToonRenderer, ToonBufferUsage, Matrix4 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
 * const data = new Float32Array(16 * 2);
 * data.set(Matrix4.createTranslation(-1, 0, 0).getElements(), 0);
 * data.set(Matrix4.createTranslation(1, 0, 0).getElements(), 16);
 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data, ToonBufferUsage.dynamic);
 * data.set(Matrix4.createTranslation(1, 0.5, 0).getElements(), 16);
 * renderer.updateInstanceBuffer(instanceBuffer, data);
 */
export const ToonBufferUsage = System.Object.freeze({
	static: "static", // 한 번 올려 오래 쓴다. (STATIC_DRAW)
	dynamic: "dynamic", // 자주 고친다. (DYNAMIC_DRAW)
});




//==============================================================================
// 툰 머티리얼. (ToonRenderer 의 몸 셰이더에 끼울 셰이더 조각, 게임마다의 확장 자리)
// - 번호, 이름, 조각과 재질 상태(그리기 차례, 섞기, 면 버리기, 깊이, 알파 시험 문턱, 키워드, 그림자, 간접광, 안개)는 MaterialBase 에서 받는다. 툰 그리기는 이 가운데 그리기 차례, 면 버리기, 깊이 비교, 스텐실, 그림자 드리움을 읽는다. (그리기 꼴의 renderQueue, cullMode, depthCompare, stencilState 가 먼저고, 그림자는 재질과 꼴이 둘 다 켜야 드리운다)
// - 엔진의 표준 기능(텍스처, 빛, 틴트, 섞기)으로 되지 않는 무늬나 연출만 조각으로 넣는다. 조각이 없는 칸은 엔진의 빈 함수가 들어간다.
// - uniformChunk: 조각 셰이더의 맨 위 칸에 들어간다. 유니폼, 상수, 함수, 정점 조각이 내보낸 in 을 적는다.
// - surfaceChunk: void applySurface(inout ToonSurface surface) 를 정의한다. 엔진이 꼭짓점 색, 텍스처, 데칼을 셈한 뒤, 틴트와 빛 전에 부른다.
//   ToonSurface { vec3 baseColor (감마 색 공간은 sRGB, 선형 색 공간은 선형, sRGB 색을 섞을 때는 toSurfaceColor 로 바꿔 넣는다), float alpha, vec3 emission (선형), vec3 normal (월드, 단위), float glow (꼭짓점 빛남), bool isUnlit,
//                 vec4 detail (꼭짓점 무늬 번호와 무늬 색), vec2 uv, vec2 uv1 (2 번 UV, 없으면 (0, 1)), vec3 localPosition (모형 좌표), vec3 worldPosition, vec3 viewDirection (면에서 카메라 쪽, 단위),
//                 float shadeOffset (빛을 받는 몫에 더할 값, 그늘 경계를 옮김), float specularMask (하이라이트 배), float rimMask (림 빛 배), float matcapMask (매트캡 세기 배, 그리기 꼴 maskTexture 의 B, 없으면 1) }
//   칸은 surface.uv 처럼 하나씩 읽고 고친다. 고친 자리, UV, 노멀, 보는 쪽은 뒤의 빛 셈이 그대로 따른다. 표면을 다른 변수에 베끼거나 값으로 받은 표면을 고치면 일부 안드로이드 GPU 에서 이 칸들이 16 비트로 줄어 무늬와 그림자가 거칠어진다.
//   (그 GPU 는 조각 셰이더의 구조체를 16 비트로 담아 엔진이 이 칸들을 구조체 밖에 둔다. 베낀 조각은 구조체 그대로 짓는다, surfacefield.js)
// - lightChunk: void applyLight(ToonSurface surface, inout ToonLighting lighting) 를 정의한다. 엔진이 해, 바탕빛, 채움, 점광과 스포트라이트, 하이라이트, 림을 모은 뒤 합치기 전에 부른다.
//   ToonLighting { vec3 irradiance (바탕색에 곱할 빛, 그늘 램프를 거친 것), vec3 specular (더할 하이라이트), vec3 rim (더할 림 빛), float shadow (0 ~ 1), float sunLevel (해를 받는 밝기 단계 0 ~ 1) }
//   합치기는 max(바탕색 x irradiance, 바탕색 x minimumBrightness) + specular x specularMask + rim x rimMask + 빛남 이다. (minimumBrightness 는 그리기 꼴, 기본 0)
// - vertexChunk: 정점 셰이더(몸, 바깥선, 그림자 깊이 셋 모두)의 맨 위 칸에 들어가고 void applyVertex(inout ToonVertex vertex) 를 정의한다. 월드로 옮기기 전에 부른다.
//   ToonVertex { vec3 localPosition, vec3 localNormal, vec3 color, vec2 material, vec4 detail, vec2 uv, vec2 uv1, vec4 tint, vec4 emissive, mat4 modelMatrix }
//   인스턴스 꼴(ToonInstanceLayout)의 사용자 어트리뷰트는 그 이름의 in 으로 읽는다. 셋 모두에 들어가므로 몸에만 있는 out 은 쓰지 않는다. (꼭짓점 어트리뷰트 이름 대신 vertex 의 칸을 쓴다)
//   노멀은 mat3(modelMatrix) 로 옮긴다. 크기가 고르지 않으면 localNormal 을 그 크기의 제곱으로 나눠 둔다.
// - 셰이더에는 엔진의 toLinear(vec3) (sRGB 를 선형으로, 감마 색 공간은 pow 2.2, 선형 색 공간은 sRGB 표준 곡선), toSurfaceColor(vec3) (sRGB 를 baseColor 의 공간으로) 와 RECIPROCAL_PI 가 있다.
//   선형 색 공간(ColorSpace.linear)이면 소스에 #define VANILLA_COLOR_SPACE_LINEAR 1 이 있고 엔진이 묶는 색 텍스처는 GPU 가 선형으로 풀어 준다. (ToonRenderer.createTexture 의 isColorData)
// - 텍스처는 그리기의 options.textures({ 유니폼 이름: 텍스처 })로 넘긴다. 엔진이 쓰지 않는 유닛(8 부터, TOON_MAXIMUM_MATERIAL_TEXTURES 개까지)을 차례로 묶고 그 이름의 sampler2D 유니폼에 유닛을 넣는다.
// - 그리기마다 다른 유니폼은 options.onBeforeDraw(program, webGL2RenderingContext) 에서 쓴다. 엔진의 유니폼은 엔진이 다시 쓰므로 머티리얼의 것만 쓴다.
//==============================================================================
/**
 * @example <caption>빛 조각으로 림을 키우고 정점 조각으로 기울이기</caption>
 * import { ToonRenderer, ToonMaterial } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const material = new ToonMaterial({
 * 	name: "leanRim",
 * 	lightChunk: "void applyLight(ToonSurface surface, inout ToonLighting lighting) { lighting.rim *= 2.0; }",
 * 	vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += vertex.localPosition.y * 0.2; }",
 * });
 * if (!renderer.prepareMaterial(material)) {
 * 	throw new Error("shader failed: " + material.getName());
 * }
 */
export class ToonMaterial extends MaterialBase {
	//==============================================================================
	// 생성. (번호, 이름, 셰이더 조각과 재질 상태, 샘플러 셈은 MaterialBase 가 든다, 면 버리기 처음 값 back, 안개 받음 처음 값 false)
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } [chunks] - { name, uniformChunk, surfaceChunk, lightChunk, vertexChunk } (없는 칸은 빈 글)
	 */
	constructor(chunks = {}) {
		super(chunks);

		this.initializeDefaults(CullMode.back, false);
	}
}

