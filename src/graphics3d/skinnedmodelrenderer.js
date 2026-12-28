//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { ShaderProgram } from "../core/graphic/shaderprogram.js";
import { LegacyLitMaterial } from "./legacylitmaterial.js";
import { LitMaterial } from "./litmaterial.js";
import { MaterialBase } from "./materialbase.js";
import { SkinnedModel, MORPH_TARGET_MAXIMUM } from "./skinnedmodel.js";
import { findDrawableOptions } from "./skinnedmodelmesh.js";
import { ToonRenderer } from "./toon/toonrenderer.js";
import { JOINT_BLOCK_GLSL, JointBlockBuffer, MORPH_WEIGHT_VECTOR_COUNT } from "./jointblock.js";
import { EnvironmentBlockBuffer, ENVIRONMENT_REFLECTION_SAMPLER_NAME, ENVIRONMENT_REFLECTION_TEXTURE_UNIT, isProbeEnvironmentBlockUsed, LIGHT_PROBE_VALUES_NAME, LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_TEXTURE_UNIT, LIGHTMAP_SAMPLER_NAME, LIGHTMAP_SCALE_OFFSET_NAME, LIGHTMAP_SETTINGS_NAME, LIGHTMAP_TEXTURE_UNIT, REFLECTION_PROBE_SAMPLER_NAME, REFLECTION_PROBE_TEXTURE_UNIT, REFLECTION_PROBE_VALUES_NAME } from "./environmentlight.js";
import { liftSurfaceFields } from "./surfacefield.js";
import { insertSkinnedEnvironment, insertSkinnedLightmapUv, isSkinnedEnvironmentSupported, isSkinnedLightmapSupported, LIT_SHADER, MORPH_GLSL } from "./litshader.js";
import { BAKED_FILL_BIT, BAKED_SUN_BIT, LightEnvironment, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS } from "./lightenvironment.js";
import { PointLightList } from "./pointlightlist.js";
import { clearBakedLightUniforms, uploadLightEnvironment, uploadPointLights, writeShiftedModelElements, ZERO_RENDER_ORIGIN } from "./renderer3d.js";
import { REFLECTION_PROBE_FLOAT_COUNT } from "./reflectionprobe.js";
import { createRelativeLightViewProjectionMatrix, DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS, SHADOW_ATLAS_MAXIMUM_LIGHTS, readShadowBias, readShadowDepthRange, readShadowFilterRadius, readShadowFilterSettings, createShadowDepthSampler } from "./shadowmap.js";
import { findSkinnedShadowRegion, insertSkinnedCharacterShadow, insertSkinnedShadowRegion, isSkinnedCharacterShadowSupported, readRegionLightElements } from "./shadowregion.js";
import { COMPARE_FUNCTION_LESS_EQUAL_INDEX, readCompareFunctionIndex, readStencilOperationBits, readStencilValueBits } from "./stencilstate.js";
import { DrawRenderState } from "./drawrenderstate.js";
import { QualityItem, ShadowFilter, readEngineQualitySettings } from "../core/qualitysettings.js";
import { IndirectMode, Shader, ShaderPass } from "./shader.js";
import { ShaderProgramPrewarm, SHADER_PREWARM_FINISH_PER_STEP } from "./shaderprogramcache.js";
export { MORPH_GLSL } from "./litshader.js"; // 모프 타깃 GLSL. (옛 자리에서도 같은 글)


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 드로어블마다의 꼴을 주지 않은 그리기의 목록.
const EMPTY_DRAWABLE_OPTIONS_LIST = System.Object.freeze([]);
// 모프 타깃 텍스처 유닛. (머티리얼 슬롯 0 / 2~8, 섀도우 맵 1, 추가 슬롯 9~ 와 겹치지 않는 값)
const MORPH_TEXTURE_UNIT = 15;
// 점광과 스포트라이트 그림자 아틀라스의 텍스처 유닛. (머티리얼의 기본 슬롯과 추가 슬롯 9 ~ 14, 모프 15 와 겹치지 않는 값)
const LOCAL_SHADOW_TEXTURE_UNIT = 16;

// 장면 빛의 처음 값. (선형, 해의 색은 확산이 바탕색 x 색 x N.L 이 되는 꼴)
const DEFAULT_SUN_COLOR = System.Object.freeze([1.15, 1.05, 0.9]);
const DEFAULT_SKY_COLOR = System.Object.freeze([0.52, 0.58, 0.66]);
const DEFAULT_GROUND_COLOR = System.Object.freeze([0.3, 0.33, 0.36]);
const LIGHT_COLOR_SCALE = System.Math.fround(3.14159265); // 장면 빛의 색에 곱할 π. (32 비트, 셰이더의 LIT_PI 와 같은 수)
const LIT_LIGHT_DECLARATION = "uniform vec3 sunRadiance;"; // 엔진 PBR 의 장면 빛 유니폼을 읽는 프래그먼트가 갖는 선언. (litshader.js)

// 추가 빛의 셰이더 정의. (장면 빛에 있을 때만 본 패스 원본에 넣는다, litshader.js)
const FILL_LIGHT_DEFINE_NAME = "LIT_FILL_LIGHT";
const POINT_LIGHTS_DEFINE_NAME = "LIT_POINT_LIGHTS";
const LOCAL_SHADOW_DEFINE_NAME = "LIT_LOCAL_SHADOW";
const ENVIRONMENT_DIFFUSE_DEFINE_NAME = "LIT_ENVIRONMENT_DIFFUSE"; // 환경 바탕빛을 넣은 변형. (정의와 함께 간접광의 글을 바꾼다, insertSkinnedEnvironment)
const ENVIRONMENT_REFLECTION_DEFINE_NAME = "LIT_ENVIRONMENT_REFLECTION"; // 환경 반사를 넣은 변형.
const LIGHT_PROBE_DEFINE_NAME = "LIT_LIGHT_PROBE"; // 라이트 프로브의 바탕빛을 넣은 변형.
const LIGHTMAP_DEFINE_NAME = "LIT_LIGHTMAP"; // 라이트맵의 바탕빛을 넣은 변형. (정점 셰이더도 두 번째 UV 를 넘긴다)
const LIGHTMAP_DIRECTION_DEFINE_NAME = "LIT_LIGHTMAP_DIRECTION"; // 방향 라이트맵을 넣은 변형.
const LIGHTMAP_BICUBIC_DEFINE_NAME = "LIT_LIGHTMAP_BICUBIC"; // 라이트맵을 쌍삼차로 읽는 변형.
const REFLECTION_PROBE_DEFINE_NAME = "LIT_REFLECTION_PROBE"; // 반사 프로브를 넣은 변형.
const REFLECTION_PROBE_BLENDING_DEFINE_NAME = "LIT_BLENDED_REFLECTION_PROBE"; // 반사 프로브 둘 섞기를 넣은 변형.
const REFLECTION_PROBE_BOX_PROJECTION_DEFINE_NAME = "REFLECTION_PROBE_BOX_PROJECTION"; // 상자 투영을 넣은 변형. (environmentlight.js 의 조각이 읽는 정의)

// 해 그림자 받기의 갈래 정의. (캐릭터 칸이 있는 판, 그림자 꿰뚫음, 정의와 함께 받기 함수의 글을 바꾼다, shadowregion.js)
const CHARACTER_SHADOW_DEFINE_NAME = "TOON_CHARACTER_SHADOW";
const SHADOW_EXTINCTION_DEFINE_NAME = "TOON_SHADOW_EXTINCTION";

// 재질이 그리기 차례 값을 정하지 않았을 때의 값. (DrawQueue3D 와 같은 값, 유니티 렌더 큐 Geometry, AlphaTest, Transparent)
export const SKINNED_RENDER_QUEUE_OPAQUE = 2000;
export const SKINNED_RENDER_QUEUE_ALPHA_TEST = 2450;
export const SKINNED_RENDER_QUEUE_TRANSPARENT = 3000;

// 점광 그림자 유니폼 올리기 칸. (applyLocalShadowUniforms 가 다시 쓴다)
const LOCAL_SHADOW_POSITION_VALUES = new System.Float32Array(SHADOW_ATLAS_MAXIMUM_LIGHTS * 4);
const LOCAL_SHADOW_FORWARD_VALUES = new System.Float32Array(SHADOW_ATLAS_MAXIMUM_LIGHTS * 4);
const LOCAL_SHADOW_UP_VALUES = new System.Float32Array(SHADOW_ATLAS_MAXIMUM_LIGHTS * 4);
const LOCAL_SHADOW_TILE_VALUES = new System.Float32Array(SHADOW_ATLAS_MAXIMUM_LIGHTS);
const PLACED_POINT_LIGHTS = new System.Int32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS); // 고른 점광을 여덟 칸 유니폼에 놓은 자리. (다시 쓴다)
const LOCAL_SHADOW_SLOT_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS);

// 와이어프레임 버텍스 셰이더. (모프 + 스키닝을 그대로 따르는 선 출력, 엔진 표준 꼭짓점 꼴)
const SKINNED_WIREFRAME_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 5) in vec4 vertexJoints;
layout(location = 6) in vec4 vertexWeights;
uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
${JOINT_BLOCK_GLSL}
${MORPH_GLSL}
void main() {
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = vec3(0.0, 1.0, 0.0);
	applyMorphTargets(morphedPosition, morphedNormal);
	mat4 skinMatrix = vertexWeights.x * jointMatrices[int(vertexJoints.x)]
		+ vertexWeights.y * jointMatrices[int(vertexJoints.y)]
		+ vertexWeights.z * jointMatrices[int(vertexJoints.z)]
		+ vertexWeights.w * jointMatrices[int(vertexJoints.w)];
	gl_Position = viewProjectionMatrix * modelMatrix * skinMatrix * vec4(morphedPosition, 1.0);
}
`;

// 와이어프레임 프래그먼트 셰이더. (단색)
const SKINNED_WIREFRAME_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
uniform vec4 wireframeColor;
out vec4 outputColor;
void main() {
	outputColor = wireframeColor;
}
`;


//==============================================================================
// 드로어블을 그리기 차례 값으로 늘어놓기. (작은 값부터, 같은 값은 모델의 차례, 차례 값을 정한 재질이 없으면 받은 배열 그대로)
//==============================================================================
/**
 * @param { Array<object> } drawableList - 모델의 드로어블.
 * @param { Function } readDefaultRenderQueue - (drawable) 을 받아 재질이 정하지 않았을 때의 값을 돌려준다.
 * @returns { Array<object> } 그릴 차례의 드로어블.
 */
function sortDrawableList(drawableList, readDefaultRenderQueue) {
	if (!drawableList.some((drawable) => drawable.material.getRenderQueue() >= 0)) {
		return drawableList;
	}
	const entryList = drawableList.map((drawable) => {
		const renderQueue = drawable.material.getRenderQueue();
		return { drawable: drawable, renderQueue: renderQueue >= 0 ? renderQueue : readDefaultRenderQueue(drawable) };
	});
	return entryList.sort((first, second) => first.renderQueue - second.renderQueue).map((entry) => entry.drawable);
}

//==============================================================================
// 재질이 정하지 않았을 때의 그리기 차례 값. (알파 컷아웃은 불투명한 것 뒤)
//==============================================================================
/**
 * @param { object } drawable - 드로어블.
 * @returns { number } 그리기 차례 값.
 */
function readDefaultRenderQueue(drawable) {
	return drawable.material instanceof LitMaterial && drawable.material.getUseAlphaCutout() ? SKINNED_RENDER_QUEUE_ALPHA_TEST : SKINNED_RENDER_QUEUE_OPAQUE;
}


//==============================================================================
// 공통 그리기 길로 그릴 수 있는 재질인지. (셰이더를 든 재질과 툰 재질, 유니폼을 스스로 거는 재질(apply 를 덮어쓴 것)은 아니다)
//==============================================================================
/**
 * @param { object } material - 드로어블의 재질.
 * @returns { boolean } 그릴 수 있으면 true.
 */
function isCommonMaterial(material) {
	return material instanceof LitMaterial ? material.apply === LitMaterial.prototype.apply : material instanceof MaterialBase;
}


//==============================================================================
// 참조 프로그램. (공통 길로 그리는 렌더러가 getShaderProgram, getActiveShaderProgram, getDepthShaderProgram 으로 내주는 것, 쓸 때 짓는다)
// - 렌더러 밖에서 쓰면 쓰임에 적는다. 그 렌더러는 그 뒤로 이 프로그램으로 그린다. (SkinnedModelRenderer.isReferenceDrawn)
//   프로그램에 무엇을 바꾸려면 프로그램 객체(getProgram, useProgram 도 이것을 부른다)나 유니폼 위치(getUniformLocation)를 받아야 하므로 이 둘이 길목이다. 재질에 참조로 넘기기만 하는 것은 지나지 않는다.
// - 지어졌는지로는 가르지 않는다. 유니폼을 스스로 거는 재질을 만나면 렌더러가 스스로 이 프로그램을 지어 쓰기 때문이다. (그때는 isOwnUse 다)
// - 렌더러를 붙들지 않게 쓰임만 나눠 쥔다. (모형 자산이 참조 프로그램을 오래 쥔다)
//==============================================================================
class ReferenceShaderProgram extends ShaderProgram {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { { isOwnUse: boolean, isTouched: boolean } } */ #referenceUse;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - WebGL2 렌더링 컨텍스트.
	 * @param { string } vertexShaderSource - 버텍스 셰이더 GLSL 소스.
	 * @param { string } fragmentShaderSource - 프래그먼트 셰이더 GLSL 소스.
	 * @param { { isOwnUse: boolean, isTouched: boolean } } referenceUse - 렌더러와 나눠 쥐는 쓰임. (isOwnUse 렌더러가 스스로 쓰는 중, isTouched 밖에서 쓴 적이 있음)
	 */
	constructor(webGL2RenderingContext, vertexShaderSource, fragmentShaderSource, referenceUse) {
		super(webGL2RenderingContext, vertexShaderSource, fragmentShaderSource, null, false, true);
		this.#referenceUse = referenceUse;
	}

	//==============================================================================
	// 유니폼 로케이션 반환. (밖에서 부른 것이면 쓰임에 적는다)
	//==============================================================================
	/**
	 * @param { string } uniformName - 유니폼 이름.
	 * @returns { WebGLUniformLocation } 유니폼 위치. (없으면 null)
	 */
	getUniformLocation(uniformName) {
		this.markTouched();
		return super.getUniformLocation(uniformName);
	}

	//==============================================================================
	// 프로그램 객체 반환. (밖에서 부른 것이면 쓰임에 적는다)
	//==============================================================================
	/**
	 * @returns { WebGLProgram } 링크한 프로그램 객체.
	 */
	getProgram() {
		this.markTouched();
		return super.getProgram();
	}

	//==============================================================================
	// 쓰임에 적기. (렌더러가 스스로 쓰는 동안은 적지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	markTouched() {
		if (!this.#referenceUse.isOwnUse) {
			this.#referenceUse.isTouched = true;
		}
	}
}


//==============================================================================
// 두 변형 이름 잇기. (빈 글은 건너뛴다)
//==============================================================================
/**
 * @param { string } first - 앞의 이름.
 * @param { string } second - 뒤의 이름.
 * @returns { string } 쉼표로 이은 글.
 */
function joinVariantNames(first, second) {
	return first === "" || second === "" ? first + second : `${first},${second}`;
}


//==============================================================================
// 스킨드 모델 렌더러. (스키닝 PBR 셰이더 템플릿 + 환경 상태 소유, 씬당 하나)
// - SkinnedModel 은 데이터/포즈만 갖고, 렌더링은 이 객체가 모델 인스턴스를 받아 수행한다.
// - 그리는 길은 둘이다. 셰이더를 주지 않고 지으면 공통 그리기 길(ToonRenderer, getRenderer3D)로 그린다. 드로어블의 LitMaterial 을 옛 겉모습 재질(LegacyLitMaterial.from)로 바꿔 그리므로 화면은 전용 셰이더로 그리던 것 그대로다.
//   그래서 공통 기능을 켜면 받는다: draw 와 drawDepth 의 끝 인자 options(그리기 꼴)의 디졸브, LOD 교차 페이드, 틴트, 빛남, UV 옮김, 모서리 어둠(setAmbientOcclusionTexture), 점광과 그 그림자, 해 그림자 판의 캐릭터 칸.
//   선의 판과 바깥선, 그리기 차례, 후처리까지 받으려면 addToDrawQueue 로 그리기 줄에 담고 getRenderer3D 의 렌더러로 그린다. 켜지 않은 기능은 셰이더에도 들어가지 않는다.
//   LitMaterial 이 아닌 재질(ToonMaterial, UnlitMaterial, LegacyLitMaterial)을 쥔 드로어블은 그 재질의 셰이딩 모형으로 그린다.
//   대체 소스나 셰이더를 주고 지은 렌더러와 그것을 상속한 HumanSkinRenderer 는 받은 셰이더에 유니폼을 걸어 그린다. (아래의 셰이더 프로그램 함수들이 그 프로그램이다, 공통 기능은 받지 않는다)
//   셰이더를 주지 않은 렌더러의 셰이더 프로그램 함수들은 같은 화면을 내는 참조 프로그램을 준다. 게임이 그것을 직접 쓰면(useProgram, getProgram, getUniformLocation) 그 렌더러는 그 뒤로 꼴 없는 그리기를 그 프로그램으로 한다.
//   그래서 유니폼 블록의 바인딩 자리를 바꾼 것처럼 프로그램에 남는 것이 화면에 나온다. 재질의 생성자에 참조로 넘기기만 한 것은 쓴 것이 아니다. (유니폼 값은 그리기마다 렌더러와 재질이 다시 건다)
//   getActiveShaderProgram, getDepthShaderProgram, uploadJointMatrices, applyMorphUniforms 를 덮어쓴 파생 렌더러도 그 함수들을 불러 그 프로그램으로 그린다.
//   어느 길이든 프레임버퍼, 뷰포트, 깊이, 섞기, 면 버리기 상태는 부르는 쪽이 건 대로 그린다.
// - 환경 상태(섀도우 맵 / 장면 빛 / 안개)는 모델이 아닌 렌더러에 설정한다. 섀도우 맵이 없으면 섀도우 유닛에 1x1 비교 깊이 텍스처를 묶는다.
// - 새 게임은 스킨 모형을 새 겉모습(DrawQueue3D.addSkinnedModel, ToonRenderer.drawSkinnedModel)으로 그린다. 이 렌더러는 옛 겉모습을 부르는 쪽의 상태로 그리는 길이다. (ARCHITECTURE.md 6-2 절)
// - 장면 빛은 getLightEnvironment 의 LightEnvironment 다. 해의 색, 하늘과 땅의 바탕빛, 채움 빛, 점광과 스포트라이트(8 개까지), 그 그림자 아틀라스(setShadowAtlas)를 여기서 정한다.
//   기본 PBR 셰이더("vanilla/lit")가 읽는다. 대체 소스와 사람 피부 셰이더는 해의 방향(sunDirection)만 받는다.
//   채움 빛과 점광은 있을 때만 셰이더에 들어간다. (처음 그릴 때 그 변형을 짓는다) 해 그림자는 setShadow(ShadowMap 객체)나 setShadowMap(깊이 텍스처와 행렬)으로 준다.
// - 캐릭터 그림자 칸: setShadow 로 준 판에 캐릭터 칸이 있으면(ShadowMap.setCharacterShadowEnabled) 장면 칸을 칸 자리로 읽고, setReceivesCharacterShadow(true) 뒤의 그리기는 캐릭터 칸까지 받아 두 칸 가운데 더 어두운 쪽을 쓴다. (처음은 받지 않음, 메시 꼴 Lit 과 같은 셈)
//   setShadowMap 은 텍스처 전체를 칸 하나로 읽는다. 캐릭터 칸을 켠 판은 setShadow 로 준다. 대체 소스(엔진의 그림자 받기 글이 없는 것)는 setShadow 여도 장면 칸만 받는다.
//   캐릭터 칸에 드리우기는 ShadowMap.beginCharacterRender 나 ToonRenderer.beginCharacterShadowPass 뒤에 drawDepth(모델, 캐릭터 칸의 행렬)를, 그리기 줄에서는 DrawQueue3D.addShadowCaster 를 쓴다.
// - 재질의 렌더 상태: 드로어블마다 재질(MaterialBase)의 스텐실(setStencilState), 깊이 비교(setDepthCompare), 깊이 쓰기 끔(setDepthWrite(false))을 걸고 그린 뒤 앞의 상태로 돌린다. 처음 값인 재질은 부르는 쪽이 건 깊이 상태 그대로다.
//   그리기 차례 값(setRenderQueue)은 모델 하나의 드로어블끼리의 차례다. (정하지 않은 것은 2000, 알파 컷아웃 2450) 모델 사이의 차례는 draw 를 부르는 차례다. 스텐실이 없는 판이면 한 번 알리고 스텐실 없이 그린다.
//   그림자 꿰뚫음(LitMaterial.setShadowExtinction)도 드로어블마다 재질에서 읽는다.
//   환경맵(LightEnvironment.setEnvironmentMap)을 주면 바탕빛과 반사를 받는다. 짓기는 draw 가 시작할 때 한다. (나눠 짓는 걸음은 draw 마다 나간다) 배경 하늘은 그리지 않는다. (ToonRenderer.drawSky)
//   라이트 프로브(LightEnvironment.setLightProbes)를 주면 바탕빛을 모델 자리의 프로브에서 받고, 반사 프로브(setReflectionProbes)를 주면 모델이 든 구역의 프로브를 비춘다. 고르는 자리는 지금 자세의 뼈들을 두르는 구이고, setProbeAnchor 로 정할 수도 있다.
//   라이트맵(LightEnvironment.setLightmaps)은 setLightmap 으로 자리를 준 뒤의 draw 가 두 번째 UV(TEXCOORD_1)로 받는다. (멈춰 있는 배경 모델, 모델 하나가 라이트맵 자리 하나다)
// - 프래그먼트 셰이더 소스를 주입하면 같은 스키닝/모프 버텍스 경로 위에 다른 셰이딩 템플릿을 세울 수 있다.
//   (파생 렌더러는 use() 후 고유 유니폼을 설정하고 draw() 를 호출한다)
// - 카메라 상대 렌더링: setRenderOrigin(렌더 원점) 뒤의 그리기는 모델 행렬과 카메라 자리에서 그 원점을 64 비트 수로 뺀 값을 올린다. (ToonRenderer.setCameraRelativeRendering 과 같은 꼴)
//   보기와 투영은 그 원점을 뺀 점을 받는 것(Camera3D.getRelativeViewProjectionMatrix), 그림자 행렬도 같은 원점의 것(ShadowMap.getRelativeLightViewProjectionMatrix)을 준다.
//   그리기의 worldOffset [x, y, z] 은 모델 행렬 앞에 거는 64 비트 월드 옮김이다. (큰 자리는 행렬 밖에 두어 32 비트 걸음으로 끊기지 않는다)
//   원점을 주지 않고(null, 기본) worldOffset 도 없으면 예전과 같은 값을 올린다.
//==============================================================================
/**
 * @example <caption>GLB 모델 하나를 태양과 안개 아래 그리기</caption>
 * import { SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./build/vanilla.js";
 *
 * const width = 640;
 * const height = 360;
 * const canvas = document.createElement("canvas");
 * canvas.width = width;
 * canvas.height = height;
 * document.body.appendChild(canvas);
 * const webGL2RenderingContext = canvas.getContext("webgl2");
 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
 * skinnedModelRenderer.setSunDirection(0.45, 0.76, 0.47);
 * skinnedModelRenderer.setFogColor(0.16, 0.2, 0.26);
 * skinnedModelRenderer.setFogRange(300, 800);
 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
 * skinnedModel.update(0);
 *
 * const cameraX = 0;
 * const cameraY = 80;
 * const cameraZ = 220;
 * const camera = new Camera3D();
 * camera.setPerspective(Math.PI / 3, 1, 2000);
 * camera.setAspectRatio(width / height);
 * const eyePosition = Vector3.create(cameraX, cameraY, cameraZ);
 * const targetPosition = Vector3.create(0, 45, 0);
 * camera.lookAt(eyePosition, targetPosition);
 * const viewProjectionMatrix = camera.getViewProjectionMatrix();
 * const viewProjectionElements = viewProjectionMatrix.getElements();
 * const modelMatrix = Matrix4.createIdentity();
 * const modelMatrixElements = modelMatrix.getElements();
 *
 * webGL2RenderingContext.viewport(0, 0, width, height);
 * webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
 * webGL2RenderingContext.clearColor(0.16, 0.2, 0.26, 1);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ);
 */
export class SkinnedModelRenderer extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { ToonRenderer | null } */ #commonRenderer = null; // 공통 그리기 길의 렌더러. (셰이더를 주지 않고 지었을 때, 아니면 null)
	/** @private @type { { isOwnUse: boolean, isTouched: boolean } } */ #referenceUse = { isOwnUse: false, isTouched: false }; // 참조 프로그램의 쓰임. (ReferenceShaderProgram)
	/** @private @type { LegacyLitMaterial | null } */ #prewarmMaterial = null; // 프로그램을 미리 지을 때의 재질. (공통 길만, 어느 재질이든 같은 프로그램이다)
	/** @private @type { WeakMap<SkinnedModel, object> } */ #drawPlanTable = new System.WeakMap(); // 모델마다 공통 길로 그릴 재질과 꼴. (readDrawPlan)
	/** @private @type { object } */ #directPass = { cameraPosition: [0, 0, 0], renderOrigin: null, isDepthOnly: false, isDepthSolid: false, isPlain: false, probeSphere: null, shadow: null, shadowStrength: 0 }; // 공통 길로 그리는 패스의 값. (다시 쓴다)
	/** @private @type { object } */ #modelMatrixHolder = { elements: null, getElements() { return this.elements; } }; // 받은 모델 행렬 원소를 Matrix4 처럼 읽게 하는 겉. (다시 쓴다)
	/** @private @type { Shader | null } */ #shader; // 그리는 셰이더. (대체 소스로 그리면 null)
	/** @private @type { ShaderProgram } */ #shaderProgram;
	/** @private @type { ShaderProgram } */ #depthShaderProgram;
	/** @private @type { ShaderProgram } */ #wireframeShaderProgram;
	/** @private @type { WebGLTexture | null } */ #shadowMapTexture; // setShadowMap 으로 받은 깊이 텍스처. (텍스처 전체가 칸 하나)
	/** @private @type { object | null } */ #receivedShadow = null; // setShadow 로 받은 판. (판과 깊이를 마지막으로 그린 때의 행렬, 치우침, 칸 자리, writeReceivedShadow, 없으면 null)
	/** @private @type { boolean } */ #receivesCharacterShadow = false; // 캐릭터 칸까지 받을지.
	/** @private @type { object | null | undefined } */ #drawShadowInput = undefined; // 지금 그리기가 받는 해 그림자. (readShadowInput, 받지 않으면 null, 그리는 때가 아니면 undefined)
	/** @private @type { DrawRenderState | null } */ #drawRenderState = null; // 재질의 스텐실과 깊이 상태 걸기. (처음 쓸 때 짓는다)
	/** @private @type { Array<number> | null } */ #savedStencilState = null; // 지금 그리기가 스텐실을 처음 걸기 앞의 스텐실 상태. (그리는 동안만)
	/** @private @type { JointBlockBuffer } */ #jointBlockBuffer; // 뼈 행렬 유니폼 블록의 버퍼.
	/** @private @type { Float32Array } */ #morphWeightValues; // 모프 가중치를 vec4 칸에 맞춰 채우는 자리.
	/** @private @type { WebGLTexture } */ #emptyShadowTexture; // 그림자를 받지 않을 때 섀도우 유닛에 묶는 1x1 비교 깊이 텍스처.
	/** @private @type { Float32Array | null } */ #lightViewProjectionElements;
	/** @private @type { number } */ #shadowStrength;
	/** @private @type { number } */ #shadowTexelSize;
	/** @private @type { LightEnvironment } */ #lightEnvironment; // 장면 빛. (해의 방향은 빛이 나아가는 쪽, setSunDirection 은 부호를 뒤집어 넣는다)
	/** @private @type { object } */ #textureShadow = { depthTexture: null, lightElements: null, texelSize: 0, lightAngularRadius: 0 }; // 공통 길에 넘기는 해 그림자. (readTextureShadow 가 다시 쓴다)
	/** @private @type { number[] } */ #fogColor;
	/** @private @type { number[] } */ #fogRange;
	/** @private @type { Array<number> } */ #renderOrigin = ZERO_RENDER_ORIGIN; // 렌더 원점. ([x, y, z] 64 비트 수, setRenderOrigin, 카메라 상대가 아니면 [0, 0, 0])
	/** @private @type { boolean } */ #isRelativePass = false; // 렌더 원점을 뺀 값으로 그리는지.
	/** @private @type { Float32Array } */ #shiftedModelElements = new System.Float32Array(16); // 렌더 원점과 worldOffset 으로 옮긴 모델 행렬 칸. (다시 쓴다)
	/** @private @type { boolean } */ #isSurfaceLifted; // 엔진 PBR 의 본 패스를 그대로 쓰는지. (그때만 표면의 칸을 전역 변수로 올린다, surfacefield.js, 받은 소스는 그대로 둔다)
	/** @private @type { string } */ #fragmentShaderSource; // 본 패스 프래그먼트 원본. (그림자 거르기 변형을 지을 때 앞에 정의를 넣는다)
	/** @private @type { string } */ #vertexShaderSource; // 본 패스 버텍스 원본.
	/** @private @type { boolean } */ #isLitLightRead; // 본 패스 프래그먼트가 엔진 PBR 의 장면 빛 유니폼을 읽는지. (해의 색 sunRadiance 를 선언한 것, 정점 셰이더만 바꾼 렌더러와 SKINNED_FRAGMENTSHADER_SOURCE 를 넘긴 것도 읽는다)
	/** @private @type { boolean } */ #isEnvironmentSupported; // 본 패스 원본이 환경 바탕빛과 반사를 넣을 자리를 갖췄는지. (엔진 PBR 의 간접광 글)
	/** @private @type { EnvironmentBlockBuffer | null } */ #environmentBlockBuffer; // 환경광 블록과 반사 큐브맵의 묶음. (환경맵을 받는 그리기가 처음 생길 때 짓는다)
	/** @private @type { number } */ #lightmapIndex = -1; // 받을 라이트맵의 자리. (-1 이면 받지 않는다)
	/** @private @type { Array<number> } */ #lightmapScaleOffset = [1, 1, 0, 0]; // 그 라이트맵 안의 자리.
	/** @private @type { boolean } */ #isLightmapSupported; // 본 패스의 두 소스가 라이트맵을 넣을 자리를 갖췄는지.
	/** @private @type { Lightmap | null } */ #drawLightmap = null; // 지금 그리기가 받는 라이트맵. (draw 안에서만)
	/** @private @type { Array<number> | null } */ #probeAnchor = null; // 프로브를 고를 월드 자리. (없으면 뼈들을 두르는 구)
	/** @private @type { ReflectionProbeGroup | null } */ #drawReflectionProbes = null; // 지금 그리기가 비추는 반사 프로브 무리. (draw 안에서만)
	/** @private @type { LightProbeGroup | null } */ #drawLightProbes = null; // 지금 그리기가 받는 라이트 프로브 무리. (draw 안에서만)
	/** @private @type { Float32Array } */ #lightProbeValues = new System.Float32Array(36); // 모델 자리의 라이트 프로브 값. (다시 쓴다)
	/** @private @type { object } */ #probeSelection = { first: null, second: null }; // 고른 반사 프로브. (다시 쓴다)
	/** @private @type { PointLightList | null } */ #pointLightList = null; // 점광을 고를 값. (점광이 LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS 보다 많은 장면을 처음 그릴 때 짓는다)
	/** @private @type { Array<number> } */ #pointLightSphere = [0, 0, 0, 0]; // 점광을 고를 구. (렌더 원점을 뺀 자리, 다시 쓴다)
	/** @private @type { Array<number> } */ #probeSphere = [0, 0, 0, 0]; // 모델의 월드 경계 구. (다시 쓴다)
	/** @private @type { Float32Array } */ #reflectionProbeValues = new System.Float32Array(REFLECTION_PROBE_FLOAT_COUNT * 2); // 반사 프로브 둘의 셰이더 값. (다시 쓴다)
	/** @private @type { Set<string> } */ #lightDefineNameSet; // 본 패스 원본이 갖춘 추가 빛의 정의 이름. (LIT_FILL_LIGHT, LIT_POINT_LIGHTS)
	/** @private @type { Map<string, ShaderProgram> } */ #filterShaderPrograms = new System.Map(); // 본 패스의 변형 프로그램. (넣은 정의 이름을 쉼표로 이은 글 → 프로그램, 그림자 거르기 SHADOW_FILTER_HARD, SHADOW_FILTER_PCSS 와 추가 빛 LIT_*, 처음 쓸 때 짓는다)
	/** @private @type { string } */ #shadowFilter = ShadowFilter.pcf3x3; // 해 그림자 거르기. (ShadowFilter)
	/** @private @type { boolean } */ #isShadowFilterQualityFollowing = true; // 거르기가 품질 항목 shadowFilter 를 따르는지. (setShadowFilter 를 부르면 끈다)
	/** @private @type { boolean } */ #isShadowEnabled = true; // 해 그림자를 받는지. (품질 항목 shadowEnabled, 꺼지면 setShadowMap 으로 받은 그림자를 읽지 않는다)
	/** @private @type { boolean } */ #isShadowEnabledQualityFollowing = true; // 해 그림자 받기가 품질 항목 shadowEnabled 를 따르는지. (setShadowEnabled 를 부르면 끈다)
	/** @private @type { boolean } */ #isShadowExtinctionEnabled = true; // 그림자 꿰뚫음을 거는지. (품질 항목 shadowPenetration, 꺼지면 재질의 값을 무시한다)
	/** @private @type { boolean } */ #isShadowExtinctionQualityFollowing = true; // 그림자 꿰뚫음이 품질 항목 shadowPenetration 을 따르는지. (setShadowExtinctionEnabled 를 부르면 끈다)
	/** @private @type { object | null } */ #shadowRegion; // 본 패스 조각 소스가 갖춘 그림자 받기 글. (findSkinnedShadowRegion, 게임이 바꾼 소스면 null)
	/** @private @type { boolean } */ #isCharacterShadowSupported; // 본 패스의 두 소스가 캐릭터 칸을 받을 수 있는지.
	/** @private @type { WeakSet<ShaderProgram> } */ #shadowDepthReadPrograms = new System.WeakSet(); // 해 그림자를 날 깊이로 읽는 변형. (PCSS, 그림자 꿰뚫음)
	/** @private @type { number } */ #appliedQualityChangeSerial = -1; // 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)
	/** @private @type { number } */ #lightAngularRadius = DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS; // PCSS 빛 각반지름. (라디안, setShadowMap 의 넷째 인자)
	/** @private @type { WebGLSampler | null } */ #shadowDepthSampler = null; // PCSS 변형이 그림자 유닛을 날 깊이로 읽을 때 묶는 샘플러 객체. (처음 쓸 때 짓는다)
	/** @private @type { WeakMap<ShaderProgram, object | null> } */ #vertexLayoutTable = new System.WeakMap(); // 프로그램마다 읽는 꼭짓점 꼴. (SkinnedModel.readVertexLayout, 표준 꼴이면 null, 처음 그릴 때 읽는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext WebGL2 렌더링 컨텍스트.
	 * @param { string | null } fragmentShaderSource 대체 프래그먼트 셰이더 소스. (null 이면 기본 PBR)
	 * @param { string | null } vertexShaderSource 대체 버텍스 셰이더 소스. (null 이면 기본 스키닝, 같은 출력 규약을 지켜야 한다. 어트리뷰트는 이름으로 찾아 붙인다: 엔진 표준 꼭짓점 꼴 ATTRIBUTE_LOCATIONS_3D 의 vertexPosition 0, vertexNormal 1, vertexJoints 5(vec4), vertexWeights 6, vertexUv 12(xy UV, zw 2 번 UV)면 드로어블의 버텍스 어레이로 그대로 그리고, 옛 꼴(vertexTextureCoordinate 2, vertexJoints 3 의 uvec4, vertexWeights 4)이나 다른 자리면 그 자리와 형식에 맞춘 버텍스 어레이를 따로 지어 그린다)
	 * @param { Shader | null } [shader] 그릴 셰이더. (기본 null 이면 대체 소스가 없을 때 공통 그리기 길에서 "vanilla/lit" 과 같은 화면으로 그린다, 주면 그 셰이더의 forward 와 shadowCaster 패스에 유니폼을 걸어 그리고 대체 소스가 있으면 그것이 먼저다)
	 * @example <caption>같은 스키닝 경로 위에 다른 프래그먼트 셰이더 세우기</caption>
	 * import { SkinnedModel, SkinnedModelRenderer } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const unlitShaderSource = `#version 300 es
	 * precision highp float;
	 * in vec3 worldNormal;
	 * in vec2 fragmentTextureCoordinate;
	 * uniform sampler2D baseColorTexture;
	 * uniform vec3 baseColorFactor;
	 * out vec4 outputColor;
	 * void main() {
	 * 	vec3 albedo = texture(baseColorTexture, fragmentTextureCoordinate).rgb * baseColorFactor;
	 * 	float light = max(dot(normalize(worldNormal), vec3(0.0, 1.0, 0.0)), 0.0) * 0.6 + 0.4;
	 * 	outputColor = vec4(albedo * light, 1.0);
	 * }
	 * `;
	 * const unlitRenderer = new SkinnedModelRenderer(webGL2RenderingContext, unlitShaderSource);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", unlitRenderer);
	 * const drawableList = skinnedModel.getDrawableList();
	 * console.log(drawableList.length);
	 */
	constructor(webGL2RenderingContext, fragmentShaderSource = null, vertexShaderSource = null, shader = null) {
		super();

		const isSourceReplaced = Boolean(fragmentShaderSource) || Boolean(vertexShaderSource);
		const drawShader = shader !== null ? shader : LIT_SHADER;
		const forwardSources = drawShader.readProgramSources({ pass: ShaderPass.forward });
		const shadowCasterSources = drawShader.readProgramSources({ pass: ShaderPass.shadowCaster });
		const resolvedFragmentShaderSource = fragmentShaderSource ? fragmentShaderSource : forwardSources.fragmentShader;
		const resolvedVertexShaderSource = vertexShaderSource ? vertexShaderSource : forwardSources.vertexShader;
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#shader = shader !== null || !isSourceReplaced ? drawShader : null;
		this.#fragmentShaderSource = resolvedFragmentShaderSource.trim();
		this.#isSurfaceLifted = !fragmentShaderSource && drawShader === LIT_SHADER;
		const drawnFragmentShaderSource = this.readDrawnFragmentShaderSource(this.#fragmentShaderSource);
		this.#vertexShaderSource = resolvedVertexShaderSource.trim();
		this.#isLitLightRead = this.#fragmentShaderSource.includes(LIT_LIGHT_DECLARATION);
		this.#isEnvironmentSupported = isSkinnedEnvironmentSupported(this.#fragmentShaderSource);
		this.#isLightmapSupported = isSkinnedLightmapSupported(this.#vertexShaderSource, this.#fragmentShaderSource);
		this.#shadowRegion = findSkinnedShadowRegion(this.#fragmentShaderSource);
		this.#isCharacterShadowSupported = this.#shadowRegion !== null && isSkinnedCharacterShadowSupported(this.#vertexShaderSource);
		this.#environmentBlockBuffer = null;
		this.#lightDefineNameSet = new System.Set([FILL_LIGHT_DEFINE_NAME, POINT_LIGHTS_DEFINE_NAME].filter((defineName) => this.#fragmentShaderSource.includes(defineName)));
		// 공통 길로 그리는 렌더러의 세 프로그램은 처음 쓸 때 짓는다. (참조 프로그램을 읽는 게임과 와이어프레임만 쓴다)
		const isCommon = !isSourceReplaced && shader === null;
		this.#shaderProgram = isCommon ? new ReferenceShaderProgram(webGL2RenderingContext, this.#vertexShaderSource, drawnFragmentShaderSource, this.#referenceUse) : new ShaderProgram(webGL2RenderingContext, this.#vertexShaderSource, drawnFragmentShaderSource);
		this.#depthShaderProgram = isCommon ? new ReferenceShaderProgram(webGL2RenderingContext, shadowCasterSources.vertexShader, shadowCasterSources.fragmentShader, this.#referenceUse) : new ShaderProgram(webGL2RenderingContext, shadowCasterSources.vertexShader, shadowCasterSources.fragmentShader);
		this.#wireframeShaderProgram = new ShaderProgram(webGL2RenderingContext, SKINNED_WIREFRAME_VERTEXSHADER_SOURCE.trim(), SKINNED_WIREFRAME_FRAGMENTSHADER_SOURCE.trim(), null, false, isCommon);
		if (isCommon) {
			this.#commonRenderer = new ToonRenderer(webGL2RenderingContext, { isToonProgramDeferred: true, ownerName: "SkinnedModelRenderer" });
			this.#prewarmMaterial = new LegacyLitMaterial({ name: "SkinnedModelRenderer" });
		}
		this.#shadowMapTexture = null;
		this.#jointBlockBuffer = new JointBlockBuffer(webGL2RenderingContext);
		this.#morphWeightValues = new System.Float32Array(MORPH_WEIGHT_VECTOR_COUNT * 4);
		this.#emptyShadowTexture = this.createEmptyShadowTexture();
		this.#lightViewProjectionElements = null;
		this.#shadowStrength = 0;
		this.#shadowTexelSize = 1 / 2048;
		this.#lightEnvironment = this.#commonRenderer !== null ? this.#commonRenderer.getLightSet().getLightEnvironment() : new LightEnvironment();
		this.#lightEnvironment.setLight([0, -1, 0], DEFAULT_SUN_COLOR, DEFAULT_SKY_COLOR, DEFAULT_GROUND_COLOR);
		this.#fogColor = [0.8, 0.85, 0.92];
		this.#fogRange = [55, 250];
		if (this.#commonRenderer !== null) {
			// 첫 그리기가 끊기지 않게 기본 몸과 그림자 깊이를 지어 둔다.
			this.applyCommonFog();
			this.buildCommonPrograms([...this.#commonRenderer.readDirectBodyRequests(this.#prewarmMaterial, ShadowFilter.pcf3x3, null), this.#commonRenderer.readDirectDepthRequest(this.#prewarmMaterial)]);
		}
	}

	//==============================================================================
	// 뼈 행렬 올리기. (JointBlock 유니폼 블록, 프로그램은 ShaderProgram 이 링크 뒤에 같은 바인딩 자리로 묶는다)
	//==============================================================================
	/**
	 * @param { Float32Array } jointMatrixArray 뼈 행렬의 수. (16 의 배수)
	 */
	uploadJointMatrices(jointMatrixArray) {
		this.#jointBlockBuffer.upload(jointMatrixArray);
	}

	//==============================================================================
	// 빈 그림자 텍스처 짓기. (1x1 깊이 1, 비교 샘플링)
	// - sampler2DShadow 유닛에 비교 모드가 없는 텍스처가 묶이면 WebGL 이 그리기를 거부하고, 깊이 텍스처가 없으면 맥 드라이버가 알린다.
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 1x1 비교 깊이 텍스처.
	 */
	createEmptyShadowTexture() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.DEPTH_COMPONENT24, 1, 1, 0, webGL2RenderingContext.DEPTH_COMPONENT, webGL2RenderingContext.UNSIGNED_INT, new System.Uint32Array([0xffffffff]));
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_MODE, webGL2RenderingContext.COMPARE_REF_TO_TEXTURE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_COMPARE_FUNC, webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		return texture;
	}

	//==============================================================================
	// 출력. (모델 인스턴스의 드로어블 순회, 머티리얼 적용 + 조인트 행렬 업로드)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 그릴 모델. (update 로 포즈를 셈한 뒤)
	 * @param { Float32Array } viewProjectionElements 보기와 투영을 곱한 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { number } cameraX 카메라 월드 X.
	 * @param { number } cameraY 카메라 월드 Y.
	 * @param { number } cameraZ 카메라 월드 Z.
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음, 머리말의 카메라 상대 렌더링)
	 * @param { object | null } [options] 모델 전체에 거는 ToonRenderer.drawMesh 의 꼴. (dissolveMode 와 dissolveAmount, lodFade, tintColor, emissiveColor, uvTransform, material 같은 것, 기본 null 이면 없음, 대체 소스나 셰이더를 준 렌더러는 읽지 않는다)
	 *   alpha 와 틴트의 알파는 내보내는 알파에만 든다. 섞기는 부르는 쪽이 켠다. material 을 주면 드로어블의 재질 대신 그 재질의 셰이딩 모형으로 그린다. (LitMaterial 은 새 겉모습, LegacyLitMaterial 은 옛 겉모습)
	 * @param { Array<{ drawable: (number | string), options: object }> } [drawableOptionsList] 드로어블마다의 꼴. (ToonRenderer.drawSkinnedModel 과 같다, 기본 없음)
	 * @example <caption>디졸브로 녹아 사라지는 모델</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, ToonDissolveMode, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * renderer.setFogRange(1000, 2000);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", renderer);
	 * skinnedModel.update(0);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 1, 2000);
	 * camera.lookAt(Vector3.create(0, 80, 220), Vector3.create(0, 45, 0), Vector3.create(0, 1, 0));
	 * webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
	 * const options = { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.4, dissolveEdgeWidth: 0.05 };
	 * renderer.draw(skinnedModel, camera.getViewProjectionMatrix().getElements(), Matrix4.createIdentity().getElements(), 0, 80, 220, null, options);
	 */
	draw(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset = null, options = null, drawableOptionsList = EMPTY_DRAWABLE_OPTIONS_LIST) {
		this.followQualitySettings();
		const drawPlan = this.readDrawPlan(skinnedModel);
		if (drawPlan !== null && !this.isReferenceDrawn(drawPlan, options, drawableOptionsList)) {
			this.drawCommon(skinnedModel, drawPlan, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset, options, drawableOptionsList, false);
			return;
		}
		this.#referenceUse.isOwnUse = true;
		try {
			this.drawWithProgram(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset);
		}
		finally {
			this.#referenceUse.isOwnUse = false;
		}
	}

	//==============================================================================
	// 참조 프로그램으로 그릴지. (게임이 참조 프로그램을 직접 쓴 렌더러의 꼴 없는 그리기, ReferenceShaderProgram)
	// - 꼴이나 모서리 어둠을 켠 그리기와 LitMaterial 이 아닌 재질은 참조 프로그램이 모르는 것이라 공통 길로 그린다.
	//==============================================================================
	/**
	 * @param { object } drawPlan - readDrawPlan 의 결과.
	 * @param { object | null } options - 부르는 쪽이 준 모델 전체의 꼴.
	 * @param { Array<object> } drawableOptionsList - 부르는 쪽이 준 드로어블마다의 꼴.
	 * @returns { boolean } 참조 프로그램으로 그리면 true.
	 * @private
	 */
	isReferenceDrawn(drawPlan, options, drawableOptionsList) {
		return this.#referenceUse.isTouched && options === null && drawableOptionsList.length === 0 && this.#commonRenderer.getAmbientOcclusionTexture() === null && drawPlan.materialList.every((material) => material instanceof LitMaterial && !(material instanceof LegacyLitMaterial));
	}

	//==============================================================================
	// 프로그램에 유니폼을 걸어 그리기. (draw 의 몸, 받은 셰이더를 쥔 렌더러와 참조 프로그램으로 그리는 렌더러)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { ArrayLike<number> } viewProjectionElements - 보기와 투영을 곱한 행렬 원소.
	 * @param { ArrayLike<number> } modelMatrixElements - 모델 월드 행렬 원소.
	 * @param { number } cameraX - 카메라 월드 X.
	 * @param { number } cameraY - 카메라 월드 Y.
	 * @param { number } cameraZ - 카메라 월드 Z.
	 * @param { Array<number> | null } worldOffset - 모델 행렬 앞에 거는 월드 옮김.
	 * @private
	 */
	drawWithProgram(skinnedModel, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset) {
		if (this.#isEnvironmentSupported) {
			this.#lightEnvironment.prepareEnvironment();
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shiftedModelElements = this.readShiftedModelElements(modelMatrixElements, worldOffset);
		this.selectDrawProbes(skinnedModel, shiftedModelElements);
		if (this.#lightEnvironment.isPointLightListed()) {
			this.writeJointSphere(this.#pointLightSphere, skinnedModel, shiftedModelElements);
		}
		const renderOrigin = this.#renderOrigin;
		this.drawDrawables(skinnedModel, skinnedModel.getDrawableList(), readDefaultRenderQueue, (shaderProgram) => {
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("viewProjectionMatrix"), false, viewProjectionElements);
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("modelMatrix"), false, shiftedModelElements);
			this.applyLightEnvironmentUniforms(shaderProgram);
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("cameraPosition"), cameraX - renderOrigin[0], cameraY - renderOrigin[1], cameraZ - renderOrigin[2]);
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("fogColor"), this.#fogColor[0], this.#fogColor[1], this.#fogColor[2]);
			webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("fogRange"), this.#fogRange[0], this.#fogRange[1]);
		}, null);
		this.#drawReflectionProbes = null;
		this.#drawLightProbes = null;
		this.#drawLightmap = null;
	}

	//==============================================================================
	// 공통 길로 그릴 재질과 꼴 읽기. (모델마다 하나를 다시 쓴다, 공통 길로 그리지 않는 렌더러나 모델이면 null)
	// - 드로어블의 LitMaterial 은 그것을 따라가는 옛 겉모습 재질로 바꾼다. 그 밖의 재질은 그대로다.
	// - 차례는 전용 셰이더로 그리던 것과 같다: 그리기 차례 값을 정한 재질이 없으면 모델의 차례, 있으면 값의 차례다. (sortDrawableList)
	// - 유니폼을 스스로 거는 재질(apply 를 덮어쓴 LitMaterial)이 하나라도 있거나 유니폼을 거는 함수를 덮어쓴 렌더러면 받은 셰이더의 길로 그린다.
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @returns { object | null } { materialList, commonMaterialList, entryList 드로어블마다의 꼴 목록({ drawable 번호, mesh, options }), orderedEntryList 그릴 차례의 목록, hasStencil 스텐실을 거는 재질이 있는지 }.
	 * @private
	 */
	readDrawPlan(skinnedModel) {
		if (this.#commonRenderer === null || this.isProgramCustomized()) {
			return null;
		}
		const drawableList = skinnedModel.getDrawableList();
		let drawPlan = this.#drawPlanTable.get(skinnedModel);
		if (drawPlan === undefined || drawPlan.entryList.length !== drawableList.length) {
			const entryList = drawableList.map((drawable, index) => {
				return { drawable: index, mesh: null, options: { material: null, renderQueue: SKINNED_RENDER_QUEUE_OPAQUE, depthWrite: undefined, isCulled: false, worldOffset: undefined, jointMatrices: null, receivesCharacterShadow: false, lightmapIndex: -1, lightmapScaleOffset: null } };
			});
			drawPlan = { materialList: [], commonMaterialList: [], entryList: entryList, orderedEntryList: entryList, hasStencil: false };
			this.#drawPlanTable.set(skinnedModel, drawPlan);
		}
		let isRenderQueueGiven = false;
		drawPlan.hasStencil = false;
		for (let index = 0; index < drawableList.length; ++index) {
			const material = drawableList[index].material;
			if (drawPlan.materialList[index] !== material) {
				drawPlan.materialList[index] = material;
				drawPlan.commonMaterialList[index] = !isCommonMaterial(material) ? null : (material instanceof LitMaterial ? LegacyLitMaterial.from(material) : material);
			}
			if (drawPlan.commonMaterialList[index] === null) {
				return null;
			}
			isRenderQueueGiven = isRenderQueueGiven || material.getRenderQueue() >= 0;
			drawPlan.hasStencil = drawPlan.hasStencil || material.getStencilState() !== null;
		}
		const skinList = skinnedModel.getSkinList();
		for (let index = 0; index < drawableList.length; ++index) {
			const drawable = drawableList[index];
			const material = drawable.material;
			const options = drawPlan.entryList[index].options;
			drawPlan.entryList[index].mesh = drawable.mesh;
			options.jointMatrices = skinList[drawable.skinIndex].jointMatrixArray;
			options.material = drawPlan.commonMaterialList[index];
			options.renderQueue = !isRenderQueueGiven ? SKINNED_RENDER_QUEUE_OPAQUE : (material.getRenderQueue() >= 0 ? material.getRenderQueue() : readDefaultRenderQueue(drawable));
			options.depthWrite = material.getDepthWrite() ? undefined : false;
			options.receivesCharacterShadow = this.#receivesCharacterShadow;
			options.lightmapIndex = this.#lightmapIndex;
			options.lightmapScaleOffset = this.#lightmapScaleOffset;
		}
		drawPlan.orderedEntryList = isRenderQueueGiven ? drawPlan.entryList.slice().sort((first, second) => first.options.renderQueue - second.options.renderQueue) : drawPlan.entryList;
		return drawPlan;
	}

	//==============================================================================
	// 프로그램이나 유니폼을 거는 함수를 덮어쓴 렌더러인지. (파생 렌더러나 함수를 갈아 끼운 것, 그 함수들을 불러 참조 프로그램으로 그린다)
	//==============================================================================
	/**
	 * @returns { boolean } 덮어썼으면 true.
	 * @private
	 */
	isProgramCustomized() {
		const prototype = SkinnedModelRenderer.prototype;
		return this.uploadJointMatrices !== prototype.uploadJointMatrices || this.applyMorphUniforms !== prototype.applyMorphUniforms || this.getActiveShaderProgram !== prototype.getActiveShaderProgram || this.getDepthShaderProgram !== prototype.getDepthShaderProgram;
	}

	//==============================================================================
	// 드로어블마다의 꼴 목록 짓기. (부르는 쪽이 준 꼴을 재질과 차례 위에 덮는다, 새 배열)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { object } drawPlan - readDrawPlan 의 결과.
	 * @param { object | null } options - 부르는 쪽이 준 모델 전체의 꼴.
	 * @param { Array<object> } drawableOptionsList - 부르는 쪽이 준 드로어블마다의 꼴.
	 * @param { Array<number> | undefined } worldOffset - 모델 행렬 앞에 거는 월드 옮김.
	 * @param { boolean } isQueued - 그리기 줄에 담을 것인지. (화면 밖 거르기와 정하지 않은 차례 값은 줄이 정한다)
	 * @returns { Array<object> } { drawable, options } 의 목록.
	 * @private
	 */
	readDrawEntryList(skinnedModel, drawPlan, options, drawableOptionsList, worldOffset, isQueued) {
		const drawableList = skinnedModel.getDrawableList();
		const nodeList = skinnedModel.getNodeList();
		return drawPlan.entryList.map((entry, index) => {
			const entryOptions = System.Object.assign({}, entry.options, { worldOffset: worldOffset });
			if (isQueued) {
				entryOptions.isCulled = undefined;
				entryOptions.renderQueue = drawableList[index].material.getRenderQueue() >= 0 ? entryOptions.renderQueue : undefined;
			}
			for (const givenOptions of [options, findDrawableOptions(drawableOptionsList, nodeList, drawableList[index], index)]) {
				if (givenOptions === null) {
					continue;
				}
				for (const name in givenOptions) {
					if (givenOptions[name] !== undefined) {
						entryOptions[name] = givenOptions[name];
					}
				}
			}
			return { drawable: entry.drawable, options: entryOptions };
		});
	}

	//==============================================================================
	// 공통 길로 그리기. (부르는 쪽이 건 GL 상태 그대로, 본 패스와 그림자 깊이가 같이 쓴다)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { object } drawPlan - readDrawPlan 의 결과.
	 * @param { ArrayLike<number> } viewProjectionElements - 보기와 투영을 곱한 행렬 원소. (그림자 깊이면 광원의 것)
	 * @param { ArrayLike<number> } modelMatrixElements - 모델 월드 행렬 원소.
	 * @param { number } cameraX - 카메라 월드 X.
	 * @param { number } cameraY - 카메라 월드 Y.
	 * @param { number } cameraZ - 카메라 월드 Z.
	 * @param { Array<number> | null } worldOffset - 모델 행렬 앞에 거는 월드 옮김.
	 * @param { object | null } options - 부르는 쪽이 준 모델 전체의 꼴.
	 * @param { Array<object> } drawableOptionsList - 부르는 쪽이 준 드로어블마다의 꼴.
	 * @param { boolean } isDepthOnly - 그림자 깊이만 그리는지.
	 * @private
	 */
	drawCommon(skinnedModel, drawPlan, viewProjectionElements, modelMatrixElements, cameraX, cameraY, cameraZ, worldOffset, options, drawableOptionsList, isDepthOnly) {
		const commonRenderer = this.#commonRenderer;
		const renderOrigin = this.#renderOrigin;
		const directPass = this.#directPass;
		directPass.cameraPosition[0] = cameraX - renderOrigin[0];
		directPass.cameraPosition[1] = cameraY - renderOrigin[1];
		directPass.cameraPosition[2] = cameraZ - renderOrigin[2];
		directPass.renderOrigin = this.#isRelativePass ? renderOrigin : null;
		directPass.isDepthOnly = isDepthOnly;
		// 오파시티 맵으로 버리는 재질의 그림자는 버리지 않고 드리운다. (부르는 쪽이 문턱을 주면 버린다)
		directPass.isDepthSolid = isDepthOnly && (options === null || !(options.alphaCutoff > 0));
		directPass.isPlain = options === null && drawableOptionsList.length === 0;
		directPass.probeSphere = isDepthOnly || (options !== null && options.probeAnchor) ? null : this.readDrawProbeSphere(skinnedModel, modelMatrixElements, worldOffset);
		directPass.shadow = this.readTextureShadow();
		directPass.shadowStrength = this.#shadowStrength;
		const isStencilSaved = !isDepthOnly && (drawPlan.hasStencil || options !== null || drawableOptionsList.length > 0);
		const savedStencilState = isStencilSaved ? this.readDrawRenderState().saveStencil() : null;
		const modelMatrixHolder = this.#modelMatrixHolder;
		modelMatrixHolder.elements = modelMatrixElements;
		commonRenderer.beginDirectPass(viewProjectionElements, directPass);
		const drawOffset = worldOffset !== null ? worldOffset : undefined;
		if (directPass.isPlain) {
			// 꼴이 없는 그리기는 드로어블마다 쥔 꼴로 바로 그린다. (꼴 객체를 다시 쓰지 않아 푼 칸과 재질 블록도 그대로 쓴다)
			for (const entry of drawPlan.orderedEntryList) {
				entry.options.worldOffset = drawOffset;
				commonRenderer.drawMesh(entry.mesh, modelMatrixHolder, entry.options);
			}
		}
		else {
			commonRenderer.drawSkinnedModel(skinnedModel, modelMatrixHolder, undefined, this.readDrawEntryList(skinnedModel, drawPlan, options, drawableOptionsList, drawOffset, false));
		}
		commonRenderer.endDirectPass();
		modelMatrixHolder.elements = null;
		if (savedStencilState !== null) {
			this.readDrawRenderState().restoreStencil(savedStencilState);
		}
	}

	//==============================================================================
	// 공통 길로 그릴 모델을 그리기 줄에 담기. (옛 겉모습 그대로 DrawQueue3D.addSkinnedModel 로, 그리기 차례와 그림자 드리우기, 선의 판과 바깥선, 모서리 어둠, 후처리까지 다른 모형과 같이 받는다)
	// - 줄은 getRenderer3D 의 렌더러로 그린다. 그 렌더러가 이 렌더러의 장면 빛, 안개, 받는 그림자를 쥔다. 다른 ToonRenderer 로 그리면 그 렌더러의 빛과 그림자를 받는다.
	// - 재질의 오파시티 맵은 그림자에도 든다. (줄의 다른 모형과 같다) setReceivesCharacterShadow 와 setLightmap 의 지금 값을 같이 담는다.
	//==============================================================================
	/**
	 * @param { DrawQueue3D } drawQueue - 담을 줄.
	 * @param { SkinnedModel } skinnedModel - 담을 모델.
	 * @param { Matrix4 } modelMatrix - 모델 월드 행렬.
	 * @param { object | null } [options] - 모델 전체에 거는 꼴. (DrawQueue3D.addSkinnedModel 과 같다, 기본 null 이면 없음)
	 * @param { Array<{ drawable: (number | string), options: object }> } [drawableOptionsList] - 드로어블마다의 꼴. (기본 없음)
	 * @returns { boolean } 담았으면 true. (대체 소스나 셰이더를 준 렌더러, 유니폼을 스스로 거는 재질을 쥔 모델이면 담지 않고 false)
	 * @example <caption>옛 겉모습 그대로 화면 공간 바깥선을 두르기</caption>
	 * import { DrawQueue3D, Matrix4, OutlineWidthUnit, ScreenOutline, SkinnedModel, SkinnedModelRenderer, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * renderer.setFogRange(1000, 2000);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", renderer);
	 * skinnedModel.update(0);
	 * const screenOutline = new ScreenOutline(webGL2RenderingContext);
	 * screenOutline.setWidth(2, OutlineWidthUnit.pixel);
	 * const queue = new DrawQueue3D();
	 * const isAdded = renderer.addToDrawQueue(queue, skinnedModel, Matrix4.createIdentity());
	 * queue.setScreenOutline(screenOutline);
	 * queue.drawWithMatrices(renderer.getRenderer3D(), Matrix4.createLookAt(Vector3.create(150, 100, 250), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 1, 1000));
	 * if (!isAdded) {
	 * 	throw new Error("the model should be queued");
	 * }
	 */
	addToDrawQueue(drawQueue, skinnedModel, modelMatrix, options = null, drawableOptionsList = EMPTY_DRAWABLE_OPTIONS_LIST) {
		const drawPlan = this.readDrawPlan(skinnedModel);
		if (drawPlan === null) {
			return false;
		}
		this.#commonRenderer.applyShadowStrength(this.#shadowStrength);
		this.#commonRenderer.writeTextureShadowInput(this.#isShadowEnabled ? this.readTextureShadow() : null, this.#shadowStrength);
		drawQueue.addSkinnedModel(skinnedModel, modelMatrix, undefined, this.readDrawEntryList(skinnedModel, drawPlan, options, drawableOptionsList, undefined, true));
		return true;
	}

	//==============================================================================
	// 공통 그리기 길의 렌더러 반환. (이 렌더러의 장면 빛, 안개, 받는 그림자, 모서리 어둠을 쥔 ToonRenderer, 그리기 줄을 이 렌더러의 빛으로 그릴 때)
	//==============================================================================
	/**
	 * @returns { ToonRenderer | null } 렌더러. (대체 소스나 셰이더를 준 렌더러면 null)
	 */
	getRenderer3D() {
		return this.#commonRenderer;
	}

	//==============================================================================
	// 모서리 어둠 텍스처 설정. (PostProcessStack.drawAmbientOcclusion 의 결과나 null, 다음 draw 부터 바탕빛에 곱한다, ToonRenderer.setAmbientOcclusionTexture 와 같다)
	// - 대체 소스나 셰이더를 준 렌더러는 받지 않는다.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture - 선의 판 크기의 RGBA8. (null 이면 끈다, 처음 값)
	 * @param { number } [directLightingStrength] - 직접 빛에 미치는 몫 0 ~ 1. (기본 0)
	 * @example <caption>모서리 어둠을 걸었다가 끄기</caption>
	 * import { SkinnedModelRenderer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const texture = webGL2RenderingContext.createTexture();
	 * renderer.setAmbientOcclusionTexture(texture, 0.5);
	 * if (renderer.getRenderer3D().getAmbientOcclusionTexture() !== texture) {
	 * 	throw new Error("ambient occlusion texture is not set");
	 * }
	 * renderer.setAmbientOcclusionTexture(null);
	 */
	setAmbientOcclusionTexture(texture, directLightingStrength = 0) {
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.setAmbientOcclusionTexture(texture, directLightingStrength);
		}
	}

	//==============================================================================
	// 공통 길의 안개 맞추기. (늘 켠다, 장면 빛의 안개로 둔다)
	//==============================================================================
	/**
	 * @private
	 */
	applyCommonFog() {
		if (this.#commonRenderer !== null) {
			this.#lightEnvironment.setFog(this.#fogColor, this.#fogRange[0], this.#fogRange[1]);
		}
	}

	//==============================================================================
	// 깊이 텍스처와 행렬로 받은 해 그림자. (setShadowMap, 받지 않으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } { depthTexture, lightElements, texelSize, lightAngularRadius }.
	 * @private
	 */
	readTextureShadow() {
		if (!this.#shadowMapTexture || !this.#lightViewProjectionElements) {
			return null;
		}
		const textureShadow = this.#textureShadow;
		textureShadow.depthTexture = this.#shadowMapTexture;
		textureShadow.lightElements = this.#lightViewProjectionElements;
		textureShadow.texelSize = this.#shadowTexelSize;
		textureShadow.lightAngularRadius = this.#lightAngularRadius;
		return textureShadow;
	}

	//==============================================================================
	// 공통 길의 프로그램 짓기. (이미 지은 것은 건너뛴다)
	//==============================================================================
	/**
	 * @param { Array<object> } requestList - { request, material } 의 목록.
	 * @private
	 */
	buildCommonPrograms(requestList) {
		for (const { request, material } of requestList) {
			this.#commonRenderer.readMeshProgramEntry(request, material);
		}
	}

	//==============================================================================
	// 드로어블 그리기. (그리기 차례 값의 차례로, 해 그림자 받기, 재질의 유니폼과 렌더 상태, 파생 렌더러의 패스도 같이 쓴다)
	// - 그림자 꿰뚫음을 켠 재질은 변형이 달라 그 자리에서 프로그램을 바꾼다. (바꿀 때마다 applyFrameUniforms 를 다시 부른다)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { Array<object> } drawableList - 그릴 드로어블. (패스에 맞는 것만)
	 * @param { Function } readDefaultRenderQueue - (drawable) 을 받아 재질이 정하지 않았을 때의 그리기 차례 값을 돌려준다.
	 * @param { Function } applyFrameUniforms - (shaderProgram) 을 받아 드로어블과 상관없는 유니폼을 넣는다. (프로그램을 쓰게 한 뒤, 해 그림자는 이 함수 뒤에 넣는다)
	 * @param { Function | null } applyDrawableUniforms - (shaderProgram, drawable) 을 받아 드로어블의 유니폼을 넣는다. (재질 앞, 없으면 null)
	 * @private
	 */
	drawDrawables(skinnedModel, drawableList, readDefaultRenderQueue, applyFrameUniforms, applyDrawableUniforms) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const skinList = skinnedModel.getSkinList();
		const shadowInput = this.readShadowInput();
		this.#drawShadowInput = shadowInput;
		let shaderProgram = null;
		let vertexLayout = null;
		let isExtinctionProgram = false;
		let programVariantName = "";
		let isShadowDepthRead = false;
		for (const drawable of sortDrawableList(drawableList, readDefaultRenderQueue)) {
			const material = drawable.material;
			const shadowExtinction = this.readDrawShadowExtinction(material);
			const materialVariantName = this.readMaterialVariantName(material);
			if (shaderProgram === null || (shadowExtinction > 0) !== isExtinctionProgram || materialVariantName !== programVariantName) {
				if (isShadowDepthRead) {
					this.bindShadowDepthSampler(false);
				}
				isExtinctionProgram = shadowExtinction > 0;
				programVariantName = materialVariantName;
				shaderProgram = isExtinctionProgram || materialVariantName !== "" ? this.readDrawShaderProgram(isExtinctionProgram, materialVariantName) : this.getActiveShaderProgram();
				shaderProgram.useProgram();
				applyFrameUniforms(shaderProgram);
				this.applyShadowMapUniforms(shaderProgram);
				isShadowDepthRead = this.applyShadowFilterUniforms(shaderProgram);
				vertexLayout = this.readVertexLayout(shaderProgram);
			}
			const skin = skinList[drawable.skinIndex];
			this.uploadJointMatrices(skin.jointMatrixArray);
			this.applyMorphUniforms(shaderProgram, drawable);
			if (applyDrawableUniforms !== null) {
				applyDrawableUniforms(shaderProgram, drawable);
			}
			material.apply(shaderProgram);
			if (isExtinctionProgram) {
				webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("shadowExtinctionScale"), shadowExtinction * shadowInput.depthRange, shadowInput.characterInput !== null ? shadowExtinction * shadowInput.characterInput.depthRange : 0);
			}
			webGL2RenderingContext.bindVertexArray(skinnedModel.readDrawableVertexArray(drawable, vertexLayout));
			const appliedRenderState = this.applyMaterialRenderState(material);
			if (drawable.isIndexed) {
				webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, drawable.indexCount, drawable.indexComponentType, drawable.indexByteOffset);
			}
			else {
				webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, drawable.vertexCount);
			}
			if (appliedRenderState !== 0) {
				this.#drawRenderState.release(appliedRenderState);
			}
		}
		webGL2RenderingContext.bindVertexArray(null);
		if (isShadowDepthRead) {
			this.bindShadowDepthSampler(false);
		}
		if (this.#savedStencilState !== null) {
			this.#drawRenderState.restoreStencil(this.#savedStencilState);
			this.#savedStencilState = null;
		}
		this.#drawShadowInput = undefined;
	}

	//==============================================================================
	// 재질의 스텐실, 깊이 비교, 깊이 쓰기 걸기. (처음 값인 재질은 GL 을 부르지 않는다)
	// - 깊이 쓰기는 재질이 끈 것만 건다. (처음 값 켬은 부르는 쪽이 정한 대로다, 블렌드 패스처럼 깊이 쓰기를 끄고 부르는 길이 있다)
	//==============================================================================
	/**
	 * @param { MaterialBase } material - 드로어블의 재질.
	 * @returns { number } 건 것의 비트. (DrawRenderState.release 에 넘긴다, 0 이면 없음)
	 * @private
	 */
	applyMaterialRenderState(material) {
		const stencilState = material.getStencilState();
		const stencilOperationBits = readStencilOperationBits(stencilState);
		const depthCompareIndex = readCompareFunctionIndex(material.getDepthCompare());
		const depthWrite = material.getDepthWrite() ? -1 : 0;
		if (stencilOperationBits < 0 && depthCompareIndex === COMPARE_FUNCTION_LESS_EQUAL_INDEX && depthWrite < 0) {
			return 0;
		}
		const drawRenderState = this.readDrawRenderState();
		if (stencilOperationBits >= 0 && this.#savedStencilState === null) {
			this.#savedStencilState = drawRenderState.saveStencil();
		}
		return drawRenderState.apply(stencilOperationBits, readStencilValueBits(stencilState), depthCompareIndex, depthWrite, false);
	}

	//==============================================================================
	// 재질의 스텐실과 깊이 상태를 거는 객체 꺼내기. (처음 쓸 때 짓는다)
	//==============================================================================
	/**
	 * @returns { DrawRenderState } 상태를 거는 객체.
	 * @private
	 */
	readDrawRenderState() {
		if (this.#drawRenderState === null) {
			this.#drawRenderState = new DrawRenderState(this.#webGL2RenderingContext, "SkinnedModelRenderer");
		}
		return this.#drawRenderState;
	}

	//==============================================================================
	// 이번 그리기가 받을 해 그림자. (setShadow 나 setShadowMap 으로 받은 것, 받지 않으면 null)
	// - setShadow 로 받은 판의 값(빛 행렬, 치우침, 해상도, 칸)이 바뀌었으면 그 자리에서 다시 읽는다. 행렬은 깊이를 마지막으로 그린 때의 것이다. 렌더 원점을 정했으면 그 원점을 뺀 점을 받는 행렬로 짓는다.
	// - 캐릭터 칸을 받을 수 없는 셰이더에는 장면 칸의 자리로 옮긴 행렬을 준다. (readRegionLightElements)
	//==============================================================================
	/**
	 * @returns { object | null } { depthTexture, lightElements, sourceElements, texelSize, resolution, lightAngularRadius, depthRange, regions, characterInput }
	 * @private
	 */
	readShadowInput() {
		if (!this.#isShadowEnabled) {
			return null;
		}
		if (this.#receivedShadow === null) {
			if (!this.#shadowMapTexture || !this.#lightViewProjectionElements) {
				return null;
			}
			const elements = this.#lightViewProjectionElements;
			return { depthTexture: this.#shadowMapTexture, lightElements: elements, sourceElements: elements, texelSize: this.#shadowTexelSize, resolution: 1 / System.Math.max(1e-6, this.#shadowTexelSize), lightAngularRadius: this.#lightAngularRadius, depthRange: readShadowDepthRange(elements), regions: null, characterInput: null };
		}
		const receivedShadow = this.#receivedShadow;
		if (receivedShadow.receivedVersion !== receivedShadow.shadowMap.getReceivedVersion()) {
			this.writeReceivedShadow(receivedShadow);
		}
		const readLightElements = (lightViewProjectionMatrix, lightBasis) => {
			return (this.#isRelativePass ? createRelativeLightViewProjectionMatrix(lightBasis, this.#renderOrigin) : lightViewProjectionMatrix).getElements();
		};
		const sourceElements = readLightElements(receivedShadow.lightViewProjectionMatrix, receivedShadow.lightBasis);
		const shadowInput = { depthTexture: receivedShadow.depthTexture, lightElements: sourceElements, sourceElements: sourceElements, texelSize: 1 / receivedShadow.resolution, resolution: receivedShadow.resolution, lightAngularRadius: receivedShadow.lightAngularRadius, depthRange: readShadowDepthRange(sourceElements), regions: receivedShadow.regions, characterInput: null };
		if (receivedShadow.characterResolution === 0) {
			return shadowInput;
		}
		if (!this.#isCharacterShadowSupported) {
			shadowInput.lightElements = readRegionLightElements(sourceElements, receivedShadow.regions);
			shadowInput.texelSize = receivedShadow.regions[2] / receivedShadow.resolution;
			return shadowInput;
		}
		const characterMatrix = receivedShadow.characterLightViewProjectionMatrix;
		const characterElements = readLightElements(characterMatrix, receivedShadow.characterLightBasis);
		shadowInput.characterInput = {
			lightElements: characterElements,
			bias: readShadowBias(characterMatrix, receivedShadow.characterResolution, receivedShadow.depthBias, receivedShadow.normalBias, readShadowFilterRadius(this.#shadowFilter)),
			filterSettings: readShadowFilterSettings(characterElements, receivedShadow.characterResolution, this.#shadowFilter, receivedShadow.lightAngularRadius),
			texelSize: 1 / receivedShadow.characterResolution,
			depthRange: readShadowDepthRange(characterElements),
		};
		return shadowInput;
	}

	//==============================================================================
	// 받은 판의 값 쥐기. (setShadow 와 판의 받는 값 번호가 바뀐 그리기, 있던 객체를 다시 쓴다)
	// - 두 칸의 행렬과 바탕은 깊이를 마지막으로 그린 때의 것이다. (ShadowMap.getReceivedLight, getReceivedCharacterLight)
	//==============================================================================
	/**
	 * @param { object } receivedShadow - 쓸 객체. (shadowMap 을 든 것, 두 칸의 행렬, 해상도, 치우침, 칸 자리를 채운다)
	 * @private
	 */
	writeReceivedShadow(receivedShadow) {
		const shadowMap = receivedShadow.shadowMap;
		const receivedLight = shadowMap.getReceivedLight();
		const receivedCharacterLight = shadowMap.getReceivedCharacterLight();
		if (receivedShadow.depthTexture !== shadowMap.getDepthTexture()) {
			receivedShadow.depthTexture = shadowMap.getDepthTexture();
			receivedShadow.regions = shadowMap.readShadowRegions(); // 칸 자리는 깊이 텍스처를 다시 지을 때만 바뀐다.
		}
		receivedShadow.receivedVersion = shadowMap.getReceivedVersion();
		receivedShadow.resolution = shadowMap.getResolution();
		receivedShadow.lightViewProjectionMatrix = receivedLight.lightViewProjectionMatrix;
		receivedShadow.lightBasis = receivedLight.lightBasis;
		receivedShadow.lightAngularRadius = shadowMap.getLightAngularRadius();
		receivedShadow.depthBias = shadowMap.getDepthBias();
		receivedShadow.normalBias = shadowMap.getNormalBias();
		receivedShadow.characterResolution = shadowMap.getCharacterResolution();
		receivedShadow.characterLightViewProjectionMatrix = receivedCharacterLight.lightViewProjectionMatrix;
		receivedShadow.characterLightBasis = receivedCharacterLight.lightBasis;
	}

	//==============================================================================
	// 지금 그리기에서 재질의 그림자 꿰뚫음 계수. (받을 그림자가 없거나 껐거나 셰이더가 갖추지 않았으면 0)
	//==============================================================================
	/**
	 * @param { LitMaterial } material - 드로어블의 재질.
	 * @returns { number } 계수. (0 이면 보통 그림자)
	 * @private
	 */
	readDrawShadowExtinction(material) {
		if (!this.#isShadowExtinctionEnabled || this.#shadowRegion === null || this.#drawShadowInput === null) {
			return 0;
		}
		return material.getShadowExtinction();
	}

	//==============================================================================
	// 해 그림자 받기의 유니폼 적용. (섀도우 샘플러 타입 불일치로 드로우가 무효화되지 않도록 강도와 무관하게 항상 바인드)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램.
	 * @private
	 */
	applyShadowMapUniforms(shaderProgram) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shadowInput = this.#drawShadowInput !== undefined ? this.#drawShadowInput : this.readShadowInput();
		if (shadowInput !== null) {
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("lightViewProjectionMatrix"), false, shadowInput.lightElements);
			webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("shadowTexelSize"), shadowInput.texelSize);
		}
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("shadowMapTexture"), 1);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("shadowStrength"), shadowInput !== null ? this.#shadowStrength : 0);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, shadowInput !== null ? shadowInput.depthTexture : this.#emptyShadowTexture);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		if (shadowInput !== null && shadowInput.characterInput !== null) {
			const characterInput = shadowInput.characterInput;
			const regions = shadowInput.regions;
			webGL2RenderingContext.uniformMatrix4fv(shaderProgram.getUniformLocation("characterLightViewProjectionMatrix"), false, characterInput.lightElements);
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("characterShadowBias"), characterInput.bias);
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("sceneShadowRegion"), regions[0], regions[1], regions[2], regions[3]);
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("characterShadowRegion"), regions[4], regions[5], regions[6], regions[7]);
			webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("characterShadowSettings"), this.#receivesCharacterShadow ? 1 : 0, characterInput.texelSize);
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("characterShadowFilterSettings"), characterInput.filterSettings);
		}
	}

	//==============================================================================
	// 받을 라이트맵의 자리 정하기. (다음 draw 부터, 모델마다 부른다)
	//==============================================================================
	/**
	 * @param { number } lightmapIndex - 장면 빛의 라이트맵 목록(LightEnvironment.setLightmaps)의 자리. (-1 이면 받지 않는다, 처음 값)
	 * @param { Array<number> } [lightmapScaleOffset] - 그 안의 자리 [u 배, v 배, u 옮김, v 옮김]. (기본 [1, 1, 0, 0], LightmapBake.readDrawOptions 의 값)
	 */
	setLightmap(lightmapIndex, lightmapScaleOffset = [1, 1, 0, 0]) {
		this.#lightmapIndex = lightmapIndex;
		this.#lightmapScaleOffset = lightmapScaleOffset.slice();
	}

	//==============================================================================
	// 프로브를 고를 월드 자리 정하기. (다음 draw 부터, 여러 모델로 나뉜 캐릭터가 같은 프로브를 받게, 유니티 Anchor Override)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 | null } probeAnchor - 월드 자리. ([x, y, z] 나 Vector3, null 이면 모델의 뼈들을 두르는 구, 처음 값)
	 */
	setProbeAnchor(probeAnchor) {
		this.#probeAnchor = probeAnchor !== null ? Vector3.from(probeAnchor).toArray() : null;
	}

	//==============================================================================
	// 이번 그리기가 비출 프로브 고르기. (장면 빛에 찍은 프로브가 없으면 아무것도 하지 않는다)
	// - 자리는 지금 자세의 뼈 자리들을 두르는 구다. (모델은 경계를 들고 있지 않다)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { Float32Array } modelElements - 렌더 원점을 뺀 모델 행렬.
	 * @private
	 */
	selectDrawProbes(skinnedModel, modelElements) {
		const lightEnvironment = this.#lightEnvironment;
		this.#drawReflectionProbes = null;
		this.#drawLightProbes = null;
		this.#drawLightmap = null;
		if (!this.#isEnvironmentSupported) {
			return;
		}
		lightEnvironment.followQualitySettings();
		this.#drawLightmap = this.#isLightmapSupported ? lightEnvironment.readLightmap(this.#lightmapIndex) : null;
		const reflectionProbes = lightEnvironment.readActiveReflectionProbes();
		this.#drawLightProbes = this.#drawLightmap === null ? lightEnvironment.readActiveLightProbes() : null;
		if (reflectionProbes === null && this.#drawLightProbes === null) {
			return;
		}
		const sphere = this.writeProbeSphere(skinnedModel, modelElements);
		if (reflectionProbes === null) {
			return;
		}
		const isBlending = lightEnvironment.isReflectionProbeBlending();
		reflectionProbes.selectProbes(sphere, isBlending, this.#probeSelection);
		const environmentMap = lightEnvironment.getEnvironmentMap();
		if (this.#probeSelection.first !== null || (isBlending && (environmentMap === null || environmentMap.getSphericalHarmonics() === null))) {
			this.#drawReflectionProbes = reflectionProbes;
		}
	}

	//==============================================================================
	// 공통 길의 그리기가 프로브를 고를 구. (장면 빛에 찍은 프로브가 없으면 null)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { ArrayLike<number> } modelMatrixElements - 모델 월드 행렬 원소.
	 * @param { Array<number> | null } worldOffset - 모델 행렬 앞에 거는 월드 옮김.
	 * @returns { Array<number> | null } [x, y, z, 반지름] 월드. (다시 쓰는 배열)
	 * @private
	 */
	readDrawProbeSphere(skinnedModel, modelMatrixElements, worldOffset) {
		const lightEnvironment = this.#lightEnvironment;
		lightEnvironment.followQualitySettings();
		const isLightProbe = lightEnvironment.readActiveLightProbes() !== null && lightEnvironment.readLightmap(this.#lightmapIndex) === null;
		if (!isLightProbe && lightEnvironment.readActiveReflectionProbes() === null) {
			return null;
		}
		return this.writeProbeSphere(skinnedModel, this.readShiftedModelElements(modelMatrixElements, worldOffset));
	}

	//==============================================================================
	// 프로브를 고를 구 셈하기. (지금 자세의 뼈 자리들을 두르는 구, setProbeAnchor 로 정했으면 가운데가 그 자리)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { ArrayLike<number> } modelElements - 렌더 원점을 뺀 모델 행렬.
	 * @returns { Array<number> } [x, y, z, 반지름] 월드. (다시 쓰는 배열)
	 * @private
	 */
	writeProbeSphere(skinnedModel, modelElements) {
		const sphere = this.#probeSphere;
		this.writeJointSphere(sphere, skinnedModel, modelElements);
		const renderOrigin = this.#renderOrigin;
		for (let axis = 0; axis < 3; ++axis) {
			sphere[axis] = this.#probeAnchor !== null ? this.#probeAnchor[axis] : renderOrigin[axis] + sphere[axis];
		}
		return sphere;
	}

	//==============================================================================
	// 지금 자세의 뼈 자리들을 두르는 구 쓰기. (뼈가 없으면 모델의 자리와 반지름 0)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - 쓸 칸. ([x, y, z, 반지름], modelElements 와 같은 원점)
	 * @param { SkinnedModel } skinnedModel - 그릴 모델.
	 * @param { ArrayLike<number> } modelElements - 렌더 원점을 뺀 모델 행렬.
	 * @private
	 */
	writeJointSphere(sphere, skinnedModel, modelElements) {
		const minimum = [System.Infinity, System.Infinity, System.Infinity];
		const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
		const nodeList = skinnedModel.getNodeList();
		for (const skin of skinnedModel.getSkinList()) {
			for (const nodeIndex of skin.jointNodeIndices) {
				const node = nodeList[nodeIndex];
				if (!node) {
					continue;
				}
				const elements = node.worldMatrix.getElements();
				for (let axis = 0; axis < 3; ++axis) {
					const value = modelElements[axis] * elements[12] + modelElements[4 + axis] * elements[13] + modelElements[8 + axis] * elements[14] + modelElements[12 + axis];
					minimum[axis] = System.Math.min(minimum[axis], value);
					maximum[axis] = System.Math.max(maximum[axis], value);
				}
			}
		}
		const hasJoint = minimum[0] <= maximum[0];
		for (let axis = 0; axis < 3; ++axis) {
			sphere[axis] = hasJoint ? (minimum[axis] + maximum[axis]) * 0.5 : modelElements[12 + axis];
		}
		sphere[3] = hasJoint ? System.Math.hypot(maximum[0] - minimum[0], maximum[1] - minimum[1], maximum[2] - minimum[2]) * 0.5 : 0;
	}

	//==============================================================================
	// 그림자 거르기 유니폼 적용. (날 깊이를 읽는 변형(PCSS, 그림자 꿰뚫음)이면 거르기 값을 넣고 그림자 유닛에 비교를 끈 샘플러 객체를 묶는다, 그린 뒤 bindShadowDepthSampler(false) 로 푼다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - use 한 본 패스 프로그램. (getActiveShaderProgram)
	 * @returns { boolean } 샘플러 객체를 묶었으면 true.
	 * @private
	 */
	applyShadowFilterUniforms(shaderProgram) {
		if (!this.#shadowDepthReadPrograms.has(shaderProgram)) {
			return false;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shadowFilterSettingsLocation = shaderProgram.getUniformLocation("shadowFilterSettings");
		if (shadowFilterSettingsLocation !== null) {
			const shadowInput = this.#drawShadowInput !== undefined ? this.#drawShadowInput : this.readShadowInput();
			const settings = shadowInput !== null ? readShadowFilterSettings(shadowInput.sourceElements, shadowInput.resolution, this.#shadowFilter, shadowInput.lightAngularRadius) : readShadowFilterSettings(null, 1, ShadowFilter.pcf3x3);
			webGL2RenderingContext.uniform4f(shadowFilterSettingsLocation, settings[0], settings[1], settings[2], settings[3]);
		}
		this.bindShadowDepthSampler(true);
		return true;
	}

	//==============================================================================
	// 그림자 유닛(1)의 샘플러 객체 걸기. (PCSS 변형이면 비교를 끈 샘플러 객체, 아니면 풀어 텍스처의 비교 설정으로 읽게)
	//==============================================================================
	/**
	 * @param { boolean } isShadowDepthRead - 그림자를 날 깊이로 읽는 프로그램인지.
	 * @private
	 */
	bindShadowDepthSampler(isShadowDepthRead) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (!isShadowDepthRead) {
			webGL2RenderingContext.bindSampler(1, null);
			return;
		}
		if (this.#shadowDepthSampler === null) {
			this.#shadowDepthSampler = createShadowDepthSampler(webGL2RenderingContext);
		}
		webGL2RenderingContext.bindSampler(1, this.#shadowDepthSampler);
	}

	//==============================================================================
	// 깊이 패스 출력. (섀도우 맵 캐스팅, ShadowMap.beginRender() 이후 호출)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 그림자를 드리울 모델.
	 * @param { Float32Array } lightViewProjectionElements 광원 뷰 투영 행렬 원소. (열 우선 4x4, 렌더 원점을 정했으면 그 원점을 뺀 점을 받는 것)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음)
	 * @param { object | null } [options] 모델 전체에 거는 꼴. (draw 와 같은 것을 주면 디졸브로 녹은 자리와 LOD 디더로 빈 자리에 그림자가 지지 않는다, 기본 null 이면 없음, 대체 소스나 셰이더를 준 렌더러는 읽지 않는다)
	 *   오파시티 맵으로 버리는 재질은 alphaCutoff 를 줄 때만 버린 자리를 비운다.
	 * @param { Array<{ drawable: (number | string), options: object }> } [drawableOptionsList] 드로어블마다의 꼴. (기본 없음)
	 */
	drawDepth(skinnedModel, lightViewProjectionElements, modelMatrixElements, worldOffset = null, options = null, drawableOptionsList = EMPTY_DRAWABLE_OPTIONS_LIST) {
		const drawPlan = this.readDrawPlan(skinnedModel);
		if (drawPlan !== null && !this.isReferenceDrawn(drawPlan, options, drawableOptionsList)) {
			const renderOrigin = this.#renderOrigin;
			this.drawCommon(skinnedModel, drawPlan, lightViewProjectionElements, modelMatrixElements, renderOrigin[0], renderOrigin[1], renderOrigin[2], worldOffset, options, drawableOptionsList, true);
			return;
		}
		this.#referenceUse.isOwnUse = true;
		try {
			this.drawDepthWithProgram(skinnedModel, lightViewProjectionElements, modelMatrixElements, worldOffset);
		}
		finally {
			this.#referenceUse.isOwnUse = false;
		}
	}

	//==============================================================================
	// 프로그램에 유니폼을 걸어 깊이 그리기. (drawDepth 의 몸, 받은 셰이더를 쥔 렌더러와 참조 프로그램으로 그리는 렌더러)
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그림자를 드리울 모델.
	 * @param { ArrayLike<number> } lightViewProjectionElements - 광원 뷰 투영 행렬 원소.
	 * @param { ArrayLike<number> } modelMatrixElements - 모델 월드 행렬 원소.
	 * @param { Array<number> | null } worldOffset - 모델 행렬 앞에 거는 월드 옮김.
	 * @private
	 */
	drawDepthWithProgram(skinnedModel, lightViewProjectionElements, modelMatrixElements, worldOffset) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const depthShaderProgram = this.getDepthShaderProgram();
		depthShaderProgram.useProgram();
		const lightViewProjectionLocation = depthShaderProgram.getUniformLocation("lightViewProjectionMatrix");
		webGL2RenderingContext.uniformMatrix4fv(lightViewProjectionLocation, false, lightViewProjectionElements);
		const modelMatrixLocation = depthShaderProgram.getUniformLocation("modelMatrix");
		const shiftedModelElements = this.readShiftedModelElements(modelMatrixElements, worldOffset);
		webGL2RenderingContext.uniformMatrix4fv(modelMatrixLocation, false, shiftedModelElements);
		const vertexLayout = this.readVertexLayout(depthShaderProgram);
		const skinList = skinnedModel.getSkinList();
		const drawableList = skinnedModel.getDrawableList();
		for (const drawable of drawableList) {
			const skin = skinList[drawable.skinIndex];
			this.uploadJointMatrices(skin.jointMatrixArray);
			this.applyMorphUniforms(depthShaderProgram, drawable);
			webGL2RenderingContext.bindVertexArray(skinnedModel.readDrawableVertexArray(drawable, vertexLayout));
			if (drawable.isIndexed) {
				webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, drawable.indexCount, drawable.indexComponentType, drawable.indexByteOffset);
			}
			else {
				webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, drawable.vertexCount);
			}
		}
		webGL2RenderingContext.bindVertexArray(null);
	}

	//==============================================================================
	// 와이어프레임 출력. (모서리 선, 모프 / 스키닝 반영, 블렌드 / 깊이 상태는 호출자가 잡는다)
	// - 드로어블 버텍스 어레이의 엘리먼트 버퍼를 잠시 선 인덱스로 바꿔 그리고 원래 인덱스로 되돌린다.
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel 선으로 그릴 모델. (처음 그릴 때 선 인덱스를 올린다)
	 * @param { Float32Array } viewProjectionElements 보기와 투영을 곱한 행렬 원소. (열 우선 4x4)
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { number } red 선 빨강. (0 ~ 1)
	 * @param { number } green 선 초록. (0 ~ 1)
	 * @param { number } blue 선 파랑. (0 ~ 1)
	 * @param { number } alpha 선 알파. (0 ~ 1, 섞기는 호출자가 켠다)
	 * @param { Array<number> | null } [worldOffset] 모델 행렬 앞에 거는 64 비트 월드 옮김. ([x, y, z], 기본 null 이면 없음)
	 * @example <caption>본 패스 위에 반투명 선 얹기</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./build/vanilla.js";
	 *
	 * const canvas = document.createElement("canvas");
	 * const webGL2RenderingContext = canvas.getContext("webgl2");
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
	 * skinnedModel.update(0);
	 * const camera = new Camera3D();
	 * const eyePosition = Vector3.create(0, 80, 220);
	 * const targetPosition = Vector3.create(0, 45, 0);
	 * camera.setPerspective(1.0, 1, 2000);
	 * camera.lookAt(eyePosition, targetPosition);
	 * const viewProjectionMatrix = camera.getViewProjectionMatrix();
	 * const viewProjectionElements = viewProjectionMatrix.getElements();
	 * const modelMatrix = Matrix4.createIdentity();
	 * const modelMatrixElements = modelMatrix.getElements();
	 * webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
	 * skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, 0, 80, 220);
	 * webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
	 * webGL2RenderingContext.blendFunc(webGL2RenderingContext.SRC_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
	 * webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
	 * skinnedModelRenderer.drawWireframe(skinnedModel, viewProjectionElements, modelMatrixElements, 0.2, 1.0, 0.6, 0.5);
	 * webGL2RenderingContext.depthFunc(webGL2RenderingContext.LESS);
	 * webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
	 */
	drawWireframe(skinnedModel, viewProjectionElements, modelMatrixElements, red, green, blue, alpha, worldOffset = null) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const wireframeShaderProgram = this.getWireframeShaderProgram();
		wireframeShaderProgram.useProgram();
		const viewProjectionLocation = wireframeShaderProgram.getUniformLocation("viewProjectionMatrix");
		webGL2RenderingContext.uniformMatrix4fv(viewProjectionLocation, false, viewProjectionElements);
		const modelMatrixLocation = wireframeShaderProgram.getUniformLocation("modelMatrix");
		const shiftedModelElements = this.readShiftedModelElements(modelMatrixElements, worldOffset);
		webGL2RenderingContext.uniformMatrix4fv(modelMatrixLocation, false, shiftedModelElements);
		const wireframeColorLocation = wireframeShaderProgram.getUniformLocation("wireframeColor");
		webGL2RenderingContext.uniform4f(wireframeColorLocation, red, green, blue, alpha);
		const skinList = skinnedModel.getSkinList();
		const drawableList = skinnedModel.getDrawableList();
		for (const drawable of drawableList) {
			if (!drawable.wireframeIndexBuffer) {
				skinnedModel.uploadWireframeIndices(drawable);
			}
			const skin = skinList[drawable.skinIndex];
			this.uploadJointMatrices(skin.jointMatrixArray);
			this.applyMorphUniforms(wireframeShaderProgram, drawable);
			webGL2RenderingContext.bindVertexArray(drawable.vertexArray);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, drawable.wireframeIndexBuffer);
			webGL2RenderingContext.drawElements(webGL2RenderingContext.LINES, drawable.wireframeIndexCount, drawable.wireframeIndexComponentType, 0);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, drawable.indexBuffer);
		}
		webGL2RenderingContext.bindVertexArray(null);
	}

	//==============================================================================
	// 모프 유니폼 적용. (드로어블의 모프 텍스처/가중치, 타깃이 없으면 개수 0 으로 비활성)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 유니폼을 넣을 셰이더 프로그램. (use 한 뒤)
	 * @param { object } drawable 모델의 드로어블.
	 */
	applyMorphUniforms(shaderProgram, drawable) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const morphTargetCountLocation = shaderProgram.getUniformLocation("morphTargetCount");
		const targetCount = drawable.morphTexture ? drawable.morphTargetList.length : 0;
		webGL2RenderingContext.uniform1i(morphTargetCountLocation, targetCount);
		if (targetCount === 0) {
			return;
		}
		const morphRowsPerTargetLocation = shaderProgram.getUniformLocation("morphRowsPerTarget");
		webGL2RenderingContext.uniform1i(morphRowsPerTargetLocation, drawable.morphRowsPerTarget);
		const morphTextureWidthLocation = shaderProgram.getUniformLocation("morphTextureWidth");
		webGL2RenderingContext.uniform1i(morphTextureWidthLocation, drawable.morphTextureWidth);
		const morphWeightsLocation = shaderProgram.getUniformLocation("morphWeights[0]");
		// 가중치는 vec4 배열로 올린다. (float 배열은 원소마다 한 칸이라 96 칸을 쓴다, 넷씩 묶으면 24 칸)
		const morphWeightValues = this.#morphWeightValues;
		morphWeightValues.fill(0);
		morphWeightValues.set(drawable.morphWeights.length > MORPH_TARGET_MAXIMUM ? drawable.morphWeights.subarray(0, MORPH_TARGET_MAXIMUM) : drawable.morphWeights);
		webGL2RenderingContext.uniform4fv(morphWeightsLocation, morphWeightValues);
		const morphTextureLocation = shaderProgram.getUniformLocation("morphTexture");
		webGL2RenderingContext.uniform1i(morphTextureLocation, MORPH_TEXTURE_UNIT);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + MORPH_TEXTURE_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, drawable.morphTexture);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 렌더 원점 정하기. (다음 그리기부터 모델 행렬과 카메라 자리에서 이 원점을 뺀 값을 올린다, null 이면 카메라 상대가 아니다, 기본 null, 머리말)
	// - 보기와 투영, 그림자 행렬은 같은 원점을 뺀 점을 받는 것을 준다. 원점은 본 패스는 카메라 눈(ToonRenderer.getRenderOrigin), 깊이 패스는 그림자 초점처럼 패스마다 바꿔도 된다.
	//==============================================================================
	/**
	 * @param { Array<number> | null } renderOrigin 렌더 원점. ([x, y, z] 64 비트 수나 null)
	 * @example <caption>원점에서 백만 떨어진 모델을 카메라 상대로 그리기</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, Camera3D, Matrix4, Vector3 } from "./build/vanilla.js";
	 *
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const skinnedModelRenderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", skinnedModelRenderer);
	 * skinnedModel.update(0);
	 * const camera = new Camera3D();
	 * camera.setPerspective(Math.PI / 3, 1, 2000);
	 * camera.lookAt(Vector3.create(1000000, 80, 1000220), Vector3.create(1000000, 45, 1000000));
	 * const eyePosition = camera.getEyePosition();
	 * skinnedModelRenderer.setRenderOrigin([eyePosition.x, eyePosition.y, eyePosition.z]);
	 * const viewProjectionElements = camera.getRelativeViewProjectionMatrix().getElements();
	 * const modelMatrixElements = Matrix4.createIdentity().getElements();
	 * skinnedModelRenderer.draw(skinnedModel, viewProjectionElements, modelMatrixElements, eyePosition.x, eyePosition.y, eyePosition.z, [1000000, 0, 1000000]);
	 * console.log(skinnedModelRenderer.getRenderOrigin());
	 */
	setRenderOrigin(renderOrigin) {
		if (renderOrigin === null) {
			this.#isRelativePass = false;
			this.#renderOrigin = ZERO_RENDER_ORIGIN;
			return;
		}
		this.#isRelativePass = true;
		this.#renderOrigin = System.Object.freeze([renderOrigin[0], renderOrigin[1], renderOrigin[2]]);
	}

	//==============================================================================
	// 렌더 원점 반환. (카메라 상대가 아니면 [0, 0, 0])
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z] (64 비트 수, 담아 둔 배열, 고치지 않는다)
	 */
	getRenderOrigin() {
		return this.#renderOrigin;
	}

	//==============================================================================
	// 그리기의 모델 행렬 수 읽기. (렌더 원점을 정했으면 빼고, worldOffset 이 있으면 더한다, 64 비트 수로 셈해 32 비트 칸에 한 번만 줄인다)
	// - 둘 다 없으면 받은 수를 그대로 돌려준다. (예전과 같은 길)
	//==============================================================================
	/**
	 * @param { Float32Array } modelMatrixElements 모델 월드 행렬 원소. (열 우선 4x4)
	 * @param { Array<number> | null | undefined } worldOffset 그리기의 월드 옮김. ([x, y, z] 나 없음)
	 * @returns { Float32Array } 올릴 모델 행렬 원소. (modelMatrixElements 나 다시 쓰는 칸)
	 * @private
	 */
	readShiftedModelElements(modelMatrixElements, worldOffset) {
		const hasWorldOffset = worldOffset !== undefined && worldOffset !== null;
		if (!this.#isRelativePass && !hasWorldOffset) {
			return modelMatrixElements;
		}
		const renderOrigin = this.#renderOrigin;
		const shiftX = (hasWorldOffset ? worldOffset[0] : 0) - renderOrigin[0];
		const shiftY = (hasWorldOffset ? worldOffset[1] : 0) - renderOrigin[1];
		const shiftZ = (hasWorldOffset ? worldOffset[2] : 0) - renderOrigin[2];
		return writeShiftedModelElements(this.#shiftedModelElements, modelMatrixElements, shiftX, shiftY, shiftZ);
	}

	//==============================================================================
	// 섀도우 맵 설정. (본 패스에서 그림자 수신, 텍스처 전체를 칸 하나로 읽는다, 캐릭터 칸을 켠 ShadowMap 은 setShadow 로 준다)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } shadowMapTexture 섀도우 맵 깊이 텍스처. (비교 샘플링, null 이면 그림자를 받지 않는다)
	 * @param { Float32Array | null } lightViewProjectionElements 광원 뷰 투영 행렬 원소. (null 이면 그림자를 받지 않는다, 렌더 원점을 정했으면 그 원점을 뺀 점을 받는 것, ShadowMap.getRelativeLightViewProjectionMatrix)
	 * @param { number } texelSize 섀도우 맵 한 텍셀의 텍스처 좌표 크기. (1 / 해상도, 표본 간격)
	 * @param { number } [lightAngularRadius] PCSS 빛 각반지름. (라디안, ShadowMap.getLightAngularRadius, 품질 항목 shadowFilter 가 PCSS 일 때만 쓴다, 기본 DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS)
	 */
	setShadowMap(shadowMapTexture, lightViewProjectionElements, texelSize, lightAngularRadius = DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS) {
		if (this.#receivedShadow !== null && this.#commonRenderer !== null) {
			this.#commonRenderer.setShadow(null);
		}
		this.#receivedShadow = null;
		this.#shadowMapTexture = shadowMapTexture;
		this.#lightViewProjectionElements = lightViewProjectionElements;
		this.#shadowTexelSize = texelSize;
		this.#lightAngularRadius = lightAngularRadius;
	}

	//==============================================================================
	// 받을 그림자 설정. (ShadowMap 객체로, ToonRenderer.setShadow 와 같은 꼴, setShadowMap 과 setShadowStrength 를 대신한다)
	// - 행렬, 해상도, 치우침, 빛 각반지름, 칸 자리를 판에서 읽는다. 한 번만 걸면 된다. 판의 빛 행렬(ShadowMap.updateLightMatrix)이나 다른 값을 바꾸면 다음 그리기가 스스로 따라간다.
	//   빛 행렬은 깊이를 마지막으로 그린 때(ShadowMap.beginRender)의 것으로 읽는다. 빛을 옮기고 깊이를 다시 그리지 않은 프레임에도 그림자가 어긋나지 않는다.
	// - 캐릭터 칸을 켠 판(ShadowMap.setCharacterShadowEnabled)은 이 함수로 준다. 장면 칸은 칸을 켜지 않은 판과 같은 자리에 그림자가 진다. 캐릭터 칸은 setReceivesCharacterShadow(true) 뒤의 그리기가 받는다.
	// - setRenderOrigin 으로 렌더 원점을 정했으면 그 원점을 뺀 점을 받는 행렬을 스스로 짓는다.
	//==============================================================================
	/**
	 * @param { ShadowMap | null } shadowMap - 받을 판. (null 이면 그림자를 받지 않는다)
	 * @param { number } [strength] - 그림자 세기 0 ~ 1. (기본 0.6, setShadowStrength 로 바꿀 수 있다)
	 * @example <caption>캐릭터 칸에 드리우고 두 칸을 모두 받기</caption>
	 * import { SkinnedModel, SkinnedModelRenderer, ShadowMap, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new SkinnedModelRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb", renderer);
	 * skinnedModel.update(0);
	 * const modelMatrixElements = Matrix4.createIdentity().getElements();
	 * const sunDirection = Vector3.create(-0.4, -1, -0.3);
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), sunDirection, 300, 1, 1000);
	 * shadowMap.fitCharacterLightMatrix([{ center: [0, 40, 0], radius: 80 }], sunDirection);
	 * shadowMap.beginRender();
	 * renderer.drawDepth(skinnedModel, shadowMap.getLightViewProjectionMatrix().getElements(), modelMatrixElements);
	 * if (shadowMap.beginCharacterRender()) {
	 * 	renderer.drawDepth(skinnedModel, shadowMap.getCharacterLightViewProjectionMatrix().getElements(), modelMatrixElements);
	 * }
	 * webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
	 * webGL2RenderingContext.viewport(0, 0, 300, 150);
	 * renderer.setShadow(shadowMap, 0.8);
	 * renderer.setReceivesCharacterShadow(true);
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.9, 1, 2000);
	 * camera.lookAt(Vector3.create(0, 80, 220), Vector3.create(0, 45, 0), Vector3.create(0, 1, 0));
	 * renderer.draw(skinnedModel, camera.getViewProjectionMatrix().getElements(), modelMatrixElements, 0, 80, 220);
	 */
	setShadow(shadowMap, strength = 0.6) {
		this.setShadowMap(null, null, this.#shadowTexelSize);
		if (shadowMap !== null) {
			this.#receivedShadow = { shadowMap: shadowMap, depthTexture: null, regions: null };
			this.writeReceivedShadow(this.#receivedShadow);
			if (this.#commonRenderer !== null) {
				this.#commonRenderer.setShadow(shadowMap, strength);
			}
		}
		this.setShadowStrength(strength);
	}

	//==============================================================================
	// 캐릭터 그림자 칸까지 받을지 정하기. (다음 그리기부터, 처음 받지 않음, 모델마다 부른다, 툰 그리기 꼴의 receivesCharacterShadow 와 같은 뜻)
	// - setShadow 로 준 판에 캐릭터 칸이 있을 때만 닿는다. 장면 칸과 캐릭터 칸 가운데 더 어두운 쪽을 써서 겹친 곳이 두 번 어두워지지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } receivesCharacterShadow - 받을지.
	 * @example
	 * import { SkinnedModelRenderer } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setReceivesCharacterShadow(true);
	 * if (!renderer.getReceivesCharacterShadow()) {
	 * 	throw new Error("the character region should be received");
	 * }
	 */
	setReceivesCharacterShadow(receivesCharacterShadow) {
		this.#receivesCharacterShadow = receivesCharacterShadow === true;
	}

	//==============================================================================
	// 캐릭터 그림자 칸까지 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true. (처음 false)
	 */
	getReceivesCharacterShadow() {
		return this.#receivesCharacterShadow;
	}

	//==============================================================================
	// 그림자 꿰뚫음 켜고 끄기. (끄면 재질의 값(LitMaterial.setShadowExtinction)을 무시하고 보통 그림자로 그린다, ToonRenderer.setShadowExtinctionEnabled 와 같은 뜻)
	// - 부르면 품질 항목 shadowPenetration 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 걸지. (처음 참)
	 * @example
	 * import { SkinnedModelRenderer } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowExtinctionEnabled(false);
	 * console.log(renderer.isShadowExtinctionEnabled());
	 */
	setShadowExtinctionEnabled(isEnabled) {
		this.#isShadowExtinctionQualityFollowing = false;
		this.#isShadowExtinctionEnabled = isEnabled === true;
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.setShadowExtinctionEnabled(isEnabled);
		}
	}

	//==============================================================================
	// 그림자 꿰뚫음을 거는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 걸면 true.
	 */
	isShadowExtinctionEnabled() {
		return this.#isShadowExtinctionEnabled;
	}

	//==============================================================================
	// 해 그림자 거르기 설정. (ShadowFilter, 처음 pcf3x3, ToonRenderer.setShadowFilter 와 같은 값)
	// - hard 는 비교 한 번, pcf3x3 은 기본 거르기, pcss16 과 pcss32 는 PCSS 다. 치우침 반지름도 같이 따른다. (readShadowFilterRadius)
	// - 본 패스 원본에 SHADOW_FILTER_HARD, SHADOW_FILTER_PCSS 이름이 있으면 그 정의를 넣은 변형을 처음 쓸 때 짓는다. (기본 PBR, HumanSkinRenderer)
	//   이름이 없는 대체 원본은 어느 거르기든 그 원본 그대로 그린다. (원본이 거르기를 정한다)
	// - 부르면 품질 항목 shadowFilter 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { string } shadowFilter - ShadowFilter. (모르는 값이면 pcf3x3)
	 * @example <caption>스키닝 모델의 그림자를 PCSS 로</caption>
	 * import { SkinnedModelRenderer, ShadowFilter } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowFilter(ShadowFilter.pcss16);
	 * console.log(renderer.getShadowFilter(), renderer.getActiveShaderProgram() !== renderer.getShaderProgram());
	 */
	setShadowFilter(shadowFilter) {
		this.#isShadowFilterQualityFollowing = false;
		this.applyShadowFilter(shadowFilter);
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.setShadowFilter(shadowFilter);
		}
	}

	//==============================================================================
	// 해 그림자 거르기 걸기. (따름을 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { string } shadowFilter - ShadowFilter.
	 * @private
	 */
	applyShadowFilter(shadowFilter) {
		this.#shadowFilter = System.Object.values(ShadowFilter).includes(shadowFilter) ? shadowFilter : ShadowFilter.pcf3x3;
	}

	//==============================================================================
	// 해 그림자 거르기 반환.
	//==============================================================================
	/**
	 * @returns { string } ShadowFilter.
	 */
	getShadowFilter() {
		return this.#shadowFilter;
	}

	//==============================================================================
	// 해 그림자 받기 설정. (끄면 setShadowMap 으로 받은 그림자를 그대로 두고 읽지 않는다, ToonRenderer.setShadowEnabled 와 같은 값)
	// - 드리우개 패스(drawDepth)는 게임이 돌리니, 끈 동안 건너뛰려면 게임이 isShadowEnabled 를 보고 건너뛴다.
	// - 부르면 품질 항목 shadowEnabled 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지.
	 * @example <caption>그림자 받기를 끄고 드리우개 패스도 건너뛰기</caption>
	 * import { SkinnedModelRenderer } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowEnabled(false);
	 * if (renderer.isShadowEnabled()) {
	 * 	throw new Error("shadow should be off");
	 * }
	 */
	setShadowEnabled(isEnabled) {
		this.#isShadowEnabledQualityFollowing = false;
		this.#isShadowEnabled = isEnabled === true;
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.setShadowEnabled(isEnabled);
		}
	}

	//==============================================================================
	// 해 그림자를 받는지 반환. (품질 따름은 그리기 입구에서 걸린다, 드리우개 패스 앞에서 부르면 그 자리에서 따른다)
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true.
	 */
	isShadowEnabled() {
		this.followQualitySettings();
		return this.#isShadowEnabled;
	}

	//==============================================================================
	// 렌더러 지우기. (공통 길의 렌더러가 지은 프로그램과 버퍼, 지운 뒤에는 그리지 않는다)
	//==============================================================================
	destroy() {
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.destroy();
			this.#commonRenderer = null;
		}
		super.destroy();
	}

	//==============================================================================
	// 이번 그리기에 쓸 본 패스 프로그램 반환. (해 그림자 거르기의 변형, 원본에 변형 이름이 없거나 pcf3x3 이면 getShaderProgram 과 같다)
	// - 셰이더를 주지 않은 렌더러는 공통 길로 그리므로 이것은 같은 화면을 내는 참조 프로그램이다. (쓸 때 짓는다, 아래 세 프로그램 함수도 같다)
	//   게임이 이것을 직접 쓰면(useProgram, getProgram, getUniformLocation) 그 뒤로 꼴 없는 그리기는 이 프로그램으로 한다. (와이어프레임 프로그램은 늘 그것으로 그리므로 상관없다)
	// - 같은 원본에 정의만 넣은 프로그램이라 유니폼 이름이 같다. 머티리얼은 Material.apply(이 프로그램) 으로 넣는다.
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 본 패스 셰이딩 프로그램.
	 */
	getActiveShaderProgram() {
		return this.readDrawShaderProgram(false);
	}

	//==============================================================================
	// 그리기에 쓸 본 패스 프로그램. (getActiveShaderProgram 과 같고, 그림자 꿰뚫음을 켠 재질이면 그 갈래를 넣은 변형)
	//==============================================================================
	/**
	 * @param { boolean } isShadowExtinction - 그림자 꿰뚫음을 켠 재질인지.
	 * @param { string } [materialVariantName] - 재질이 고르는 변형 이름. (readMaterialVariantName, 기본 빈 글)
	 * @returns { ShaderProgram } 본 패스 셰이딩 프로그램.
	 * @private
	 */
	readDrawShaderProgram(isShadowExtinction, materialVariantName = "") {
		const variantName = joinVariantNames(this.readVariantName(this.#shadowFilter, isShadowExtinction), materialVariantName);
		if (variantName === "") {
			return this.#shaderProgram;
		}
		return this.readFilterShaderProgram(variantName);
	}

	//==============================================================================
	// 드로어블의 재질이 고르는 프로그램 변형 이름. (파생 렌더러가 재질마다 다른 셈을 넣을 때 덮어쓴다, 본 패스 원본에 넣을 정의 이름을 쉼표로 이은 글)
	//==============================================================================
	/**
	 * @param { LitMaterial } material - 드로어블의 재질.
	 * @returns { string } 변형 이름. (기본 빈 글)
	 * @private
	 */
	readMaterialVariantName(material) {
		return "";
	}

	//==============================================================================
	// 미리 지을 재질 변형 이름. (readMaterialVariantName 을 덮어쓴 파생 렌더러가 같이 덮어쓴다)
	//==============================================================================
	/**
	 * @returns { Array<string> } 변형 이름. (기본 빈 글 하나)
	 * @private
	 */
	readPrewarmMaterialVariantNames() {
		return [""];
	}

	//==============================================================================
	// 변형의 정점 셰이더. (재질 변형이 정점 셰이더도 바꾸는 파생 렌더러가 덮어쓴다)
	//==============================================================================
	/**
	 * @param { string } vertexShaderSource - 본 패스 정점 셰이더.
	 * @param { string } variantName - 변형 이름.
	 * @returns { string } 변형의 정점 셰이더. (기본 받은 것 그대로)
	 * @private
	 */
	readVariantVertexShaderSource(vertexShaderSource, variantName) {
		return vertexShaderSource;
	}

	//==============================================================================
	// 이번 그리기의 변형 이름. (본 패스 원본에 넣을 정의 이름을 쉼표로 이은 글, 그림자 거르기 뒤에 추가 빛, 없으면 빈 글)
	// - 추가 빛은 장면 빛에 채움 빛의 색이나 점광이 있을 때 넣는다. 점광 그림자는 장면 빛이 아틀라스를 받을 때(LightEnvironment.setShadowAtlas) 넣는다.
	//==============================================================================
	/**
	 * @param { string } shadowFilter - 해 그림자 거르기. (ShadowFilter)
	 * @param { boolean } [isShadowExtinction] - 그림자 꿰뚫음을 켠 재질인지. (기본 false)
	 * @returns { string } 변형 이름.
	 * @private
	 */
	readVariantName(shadowFilter, isShadowExtinction = false) {
		const lightEnvironment = this.#lightEnvironment;
		lightEnvironment.followQualitySettings();
		const defineNameList = [];
		const shadowFilterDefineName = this.readShadowFilterDefineName(shadowFilter);
		if (shadowFilterDefineName !== null) {
			defineNameList.push(shadowFilterDefineName);
		}
		const bakedLightMask = this.readReceivedBakedLightMask();
		const fillColor = lightEnvironment.getFillLight().color;
		if ((bakedLightMask & BAKED_FILL_BIT) === 0 && (fillColor[0] !== 0 || fillColor[1] !== 0 || fillColor[2] !== 0) && this.#lightDefineNameSet.has(FILL_LIGHT_DEFINE_NAME)) {
			defineNameList.push(FILL_LIGHT_DEFINE_NAME);
		}
		const pointLightBits = (1 << lightEnvironment.getPointLightCount()) - 1;
		if ((bakedLightMask & pointLightBits) !== pointLightBits && this.#lightDefineNameSet.has(POINT_LIGHTS_DEFINE_NAME)) {
			defineNameList.push(POINT_LIGHTS_DEFINE_NAME);
			if (lightEnvironment.hasShadowAtlas()) {
				defineNameList.push(LOCAL_SHADOW_DEFINE_NAME);
			}
		}
		if (this.#isEnvironmentSupported) {
			if (this.#drawLightmap !== null) {
				defineNameList.push(LIGHTMAP_DEFINE_NAME);
				if (lightEnvironment.isLightmapDirectional() && this.#drawLightmap.getDirectionTexture() !== null) {
					defineNameList.push(LIGHTMAP_DIRECTION_DEFINE_NAME);
				}
				if (lightEnvironment.isLightmapBicubic()) {
					defineNameList.push(LIGHTMAP_BICUBIC_DEFINE_NAME);
				}
			}
			else if (this.#drawLightProbes !== null) {
				defineNameList.push(LIGHT_PROBE_DEFINE_NAME);
			}
			else if (lightEnvironment.readActiveIndirectMode() === IndirectMode.sphericalHarmonics) {
				defineNameList.push(ENVIRONMENT_DIFFUSE_DEFINE_NAME);
			}
			const isReflectionProbe = this.#drawReflectionProbes !== null;
			if (lightEnvironment.isReflectionActive() && (!isReflectionProbe || lightEnvironment.isReflectionProbeBlending())) {
				defineNameList.push(ENVIRONMENT_REFLECTION_DEFINE_NAME);
			}
			if (isReflectionProbe) {
				defineNameList.push(REFLECTION_PROBE_DEFINE_NAME);
				if (lightEnvironment.isReflectionProbeBlending()) {
					defineNameList.push(REFLECTION_PROBE_BLENDING_DEFINE_NAME);
				}
				if (lightEnvironment.isReflectionProbeBoxProjection()) {
					defineNameList.push(REFLECTION_PROBE_BOX_PROJECTION_DEFINE_NAME);
				}
			}
		}
		// 캐릭터 칸이 있는 판은 받지 않는 그리기도 칸 자리로 읽는다. (툰과 같다)
		if (this.#isCharacterShadowSupported && this.#isShadowEnabled && this.#receivedShadow !== null && this.#receivedShadow.shadowMap.getCharacterResolution() > 0) {
			defineNameList.push(CHARACTER_SHADOW_DEFINE_NAME);
		}
		if (isShadowExtinction && this.#shadowRegion !== null) {
			defineNameList.push(SHADOW_EXTINCTION_DEFINE_NAME);
		}
		return defineNameList.join(",");
	}

	//==============================================================================
	// 이번 그리기가 구운 것으로 이미 받은 빛의 비트. (라이트맵이나 직접까지 구운 라이트 프로브를 받을 때, 아니면 0)
	//==============================================================================
	/**
	 * @returns { number } LightEnvironment.readBakedLightMask 의 비트.
	 * @private
	 */
	readReceivedBakedLightMask() {
		const isBakedReceived = this.#drawLightmap !== null || (this.#drawLightProbes !== null && this.#drawLightProbes.hasBakedLights());
		return isBakedReceived ? this.#lightEnvironment.readBakedLightMask() : 0;
	}

	//==============================================================================
	// 장면 빛의 유니폼 적용. (해의 방향은 면에서 해 쪽으로 모든 셰이더에, 색과 바탕빛과 추가 빛은 엔진 PBR 의 빛 유니폼을 선언한 프래그먼트에만)
	// - 그 밖의 대체 소스와 셰이더에는 해의 방향만 넣는다. (게임이 같은 이름의 유니폼을 스스로 채울 수 있어 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램.
	 * @private
	 */
	applyLightEnvironmentUniforms(shaderProgram) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const lightEnvironment = this.#lightEnvironment;
		if (this.#isLitLightRead) {
			uploadLightEnvironment(webGL2RenderingContext, shaderProgram, lightEnvironment, this.#renderOrigin);
			// 해의 색은 π 를 곱해 넘긴다. (확산이 바탕색 x 해 색 x N.L 이 되는 꼴, 32 비트로 먼저 곱해 셰이더 상수로 접히던 값과 같다)
			const bakedLightMask = this.readReceivedBakedLightMask();
			clearBakedLightUniforms(webGL2RenderingContext, shaderProgram, bakedLightMask);
			const isPointLightListed = lightEnvironment.isPointLightListed();
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("pointLightCulledMask"), isPointLightListed ? this.applyPlacedPointLights(shaderProgram, lightEnvironment, bakedLightMask !== 0) : bakedLightMask & 255);
			const sunColor = (bakedLightMask & BAKED_SUN_BIT) !== 0 ? [0, 0, 0] : lightEnvironment.getSunColor();
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("sunRadiance"), System.Math.fround(sunColor[0]) * LIGHT_COLOR_SCALE, System.Math.fround(sunColor[1]) * LIGHT_COLOR_SCALE, System.Math.fround(sunColor[2]) * LIGHT_COLOR_SCALE);
			if (shaderProgram.getUniformLocation("localShadowTexture") !== null) {
				this.applyLocalShadowUniforms(shaderProgram, lightEnvironment, isPointLightListed ? PLACED_POINT_LIGHTS : null);
			}
			const isReflectionProbe = this.#drawReflectionProbes !== null;
			const isBlending = lightEnvironment.isReflectionProbeBlending();
			const isReflection = lightEnvironment.isReflectionActive() && (!isReflectionProbe || isBlending);
			const isLightProbe = this.#drawLightProbes !== null;
			const isLightmap = this.#drawLightmap !== null;
			if (isLightmap) {
				this.applyLightmapUniforms(shaderProgram, lightEnvironment);
			}
			const isHarmonics = !isLightProbe && !isLightmap && lightEnvironment.readActiveIndirectMode() === IndirectMode.sphericalHarmonics;
			if (isLightProbe) {
				this.#drawLightProbes.writeIrradianceVectors(this.#lightProbeValues, this.#probeSphere, lightEnvironment.readBaseIrradianceVectors(1));
				this.#lightProbeValues[3] = lightEnvironment.getReflectionIntensity();
				webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation(LIGHT_PROBE_VALUES_NAME), this.#lightProbeValues);
			}
			if (isReflectionProbe) {
				this.#drawReflectionProbes.writeSelectionValues(this.#reflectionProbeValues, this.#probeSelection, this.#renderOrigin, lightEnvironment.getReflectionIntensity());
				webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation(REFLECTION_PROBE_VALUES_NAME), this.#reflectionProbeValues);
				webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation(REFLECTION_PROBE_SAMPLER_NAME), REFLECTION_PROBE_TEXTURE_UNIT);
				webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + REFLECTION_PROBE_TEXTURE_UNIT);
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D_ARRAY, this.#drawReflectionProbes.getTexture());
				webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
			}
			if (this.#isEnvironmentSupported && (isReflectionProbe || isLightProbe || isLightmap ? isProbeEnvironmentBlockUsed(isHarmonics, isReflection, { isLightProbe: isLightProbe, isReflectionProbe: isReflectionProbe, isBlending: isReflectionProbe && isBlending, isLightmap: isLightmap }) : isReflection || isHarmonics)) {
				if (this.#environmentBlockBuffer === null) {
					this.#environmentBlockBuffer = new EnvironmentBlockBuffer(webGL2RenderingContext);
				}
				this.#environmentBlockBuffer.forgetBinding();
				this.#environmentBlockBuffer.bind(lightEnvironment, isReflection);
				webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation(ENVIRONMENT_REFLECTION_SAMPLER_NAME), ENVIRONMENT_REFLECTION_TEXTURE_UNIT);
			}
		}
		const sunDirection = lightEnvironment.getSunDirection();
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("sunDirection"), -sunDirection[0], -sunDirection[1], -sunDirection[2]);
	}

	//==============================================================================
	// 점광이 여덟보다 많은 장면에서 이 모델에 걸 점광을 골라 여덟 칸 유니폼에 올리기. (지금 자세의 뼈 자리들을 두르는 구에 센 것부터 한도까지)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { boolean } isBakedSkipped - 직접까지 구운 점광을 뺄지.
	 * @returns { number } 빈 칸의 비트. (pointLightCulledMask, 놓은 번호는 PLACED_POINT_LIGHTS 에 있다)
	 * @private
	 */
	applyPlacedPointLights(shaderProgram, lightEnvironment, isBakedSkipped) {
		if (this.#pointLightList === null) {
			this.#pointLightList = new PointLightList(this.#webGL2RenderingContext);
		}
		const renderOrigin = this.#renderOrigin;
		const record = this.#pointLightList.readRecord(lightEnvironment, renderOrigin, null);
		const sphere = this.#pointLightSphere;
		const selectedCount = PointLightList.selectPointLights(record, sphere[0], sphere[1], sphere[2], sphere[3], lightEnvironment.getPointLightCount(), false, isBakedSkipped);
		PointLightList.writePlacedIndices(PLACED_POINT_LIGHTS, selectedCount, record.shadowSlots);
		uploadPointLights(this.#webGL2RenderingContext, shaderProgram, lightEnvironment.getPointLights(), PLACED_POINT_LIGHTS, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, renderOrigin, 0);
		let culledMask = 0;
		for (let place = 0; place < LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS; ++place) {
			culledMask |= PLACED_POINT_LIGHTS[place] < 0 ? 1 << place : 0;
		}
		return culledMask;
	}

	//==============================================================================
	// 라이트맵의 유니폼 적용. (텍스처 둘과 그 안의 자리)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램. (라이트맵을 넣은 변형)
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @private
	 */
	applyLightmapUniforms(shaderProgram, lightEnvironment) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const lightmap = this.#drawLightmap;
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation(LIGHTMAP_SCALE_OFFSET_NAME), this.#lightmapScaleOffset);
		webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation(LIGHTMAP_SETTINGS_NAME), lightmap.getRgbmRange(), lightEnvironment.getReflectionIntensity());
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation(LIGHTMAP_SAMPLER_NAME), LIGHTMAP_TEXTURE_UNIT);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + LIGHTMAP_TEXTURE_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, lightmap.getColorTexture());
		const directionLocation = shaderProgram.getUniformLocation(LIGHTMAP_DIRECTION_SAMPLER_NAME);
		if (directionLocation !== null) {
			webGL2RenderingContext.uniform1i(directionLocation, LIGHTMAP_DIRECTION_TEXTURE_UNIT);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + LIGHTMAP_DIRECTION_TEXTURE_UNIT);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, lightmap.getDirectionTexture());
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자의 유니폼 적용. (장면 빛이 받는 아틀라스의 칸 자리와 깊이 텍스처)
	// - 칸 자리의 뜻은 툰 렌더러의 프레임 블록과 같다. (localShadowAtlas 는 격자 수, 칸 크기, 텍셀 크기, 세기, 점광마다 pointLightShadowSlots 는 칸 번호 + 1)
	// - 빛의 자리와 칸 나눔은 깊이를 마지막으로 그린 때의 것이다. (ShadowAtlas.getReceivedLayout)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 본 패스 프로그램.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛. (아틀라스를 받는 것)
	 * @param { Int32Array | null } [placedIndices] - 점광 칸마다 놓은 빛 번호. (applyPlacedPointLights, 기본 null 이면 칸 번호와 같은 빛)
	 * @private
	 */
	applyLocalShadowUniforms(shaderProgram, lightEnvironment, placedIndices = null) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const shadowAtlas = lightEnvironment.getShadowAtlas();
		const receivedLayout = shadowAtlas.getReceivedLayout();
		const renderOrigin = this.#renderOrigin;
		const resolution = shadowAtlas.getResolution();
		const positionValues = LOCAL_SHADOW_POSITION_VALUES;
		const forwardValues = LOCAL_SHADOW_FORWARD_VALUES;
		const upValues = LOCAL_SHADOW_UP_VALUES;
		const tileValues = LOCAL_SHADOW_TILE_VALUES;
		const slotValues = LOCAL_SHADOW_SLOT_VALUES;
		for (const values of [positionValues, forwardValues, upValues, tileValues, slotValues]) {
			values.fill(0);
		}
		receivedLayout.lights.forEach((light, slot) => {
			const place = placedIndices !== null ? placedIndices.indexOf(light.lightIndex) : light.lightIndex;
			if (place >= 0 && place < LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS) {
				slotValues[place] = slot + 1;
			}
			positionValues.set([light.position[0] - renderOrigin[0], light.position[1] - renderOrigin[1], light.position[2] - renderOrigin[2], light.near], slot * 4);
			forwardValues.set([light.forward[0], light.forward[1], light.forward[2], light.far], slot * 4);
			upValues.set([light.up[0], light.up[1], light.up[2], light.tangent], slot * 4);
			tileValues[slot] = light.firstTile;
		});
		webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("localShadowAtlas"), receivedLayout.gridSize, receivedLayout.tileSize / resolution, 1 / resolution, System.Math.max(0, System.Math.min(1, lightEnvironment.getShadowAtlasStrength())));
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("localShadowPositions[0]"), positionValues);
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("localShadowForwards[0]"), forwardValues);
		webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("localShadowUps[0]"), upValues);
		webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("localShadowTiles[0]"), tileValues);
		webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("pointLightShadowSlots[0]"), slotValues);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("localShadowTexture"), LOCAL_SHADOW_TEXTURE_UNIT);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + LOCAL_SHADOW_TEXTURE_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, shadowAtlas.getDepthTexture());
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 짓는 본 패스 프래그먼트 읽기. (엔진 PBR 이면 표면의 자리와 UV 와 노멀을 전역 변수로 올린 글)
	//==============================================================================
	/**
	 * @param { string } fragmentShaderSource - 변형까지 넣은 프래그먼트.
	 * @returns { string } 짓는 프래그먼트.
	 * @private
	 */
	readDrawnFragmentShaderSource(fragmentShaderSource) {
		return this.#isSurfaceLifted ? liftSurfaceFields(fragmentShaderSource, "Surface") : fragmentShaderSource;
	}

	//==============================================================================
	// 본 패스 변형 프로그램 꺼내기. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @param { string } defineName - 변형 정의 이름. (SHADOW_FILTER_HARD, SHADOW_FILTER_PCSS)
	 * @returns { ShaderProgram } 본 패스 셰이딩 프로그램.
	 * @private
	 */
	readFilterShaderProgram(variantName) {
		let shaderProgram = this.#filterShaderPrograms.get(variantName);
		if (shaderProgram === undefined) {
			const defineText = variantName.split(",").map((defineName) => `#define ${defineName}\n`).join("");
			const isHarmonics = variantName.includes(ENVIRONMENT_DIFFUSE_DEFINE_NAME);
			const isReflection = variantName.includes(ENVIRONMENT_REFLECTION_DEFINE_NAME);
			const isReflectionProbe = variantName.includes(REFLECTION_PROBE_DEFINE_NAME);
			const isLightProbe = variantName.includes(LIGHT_PROBE_DEFINE_NAME);
			const isLightmap = variantName.includes(LIGHTMAP_DEFINE_NAME);
			const probeFeatures = isReflectionProbe || isLightProbe || isLightmap ? { isLightProbe: isLightProbe, isReflectionProbe: isReflectionProbe, isBlending: variantName.includes(REFLECTION_PROBE_BLENDING_DEFINE_NAME), isLightmap: isLightmap, isLightmapDirectional: variantName.includes(LIGHTMAP_DIRECTION_DEFINE_NAME), isLightmapBicubic: variantName.includes(LIGHTMAP_BICUBIC_DEFINE_NAME) } : null;
			const baseSource = isHarmonics || isReflection || probeFeatures !== null ? insertSkinnedEnvironment(this.#fragmentShaderSource, isHarmonics, isReflection, probeFeatures) : this.#fragmentShaderSource;
			const isCharacterShadow = variantName.includes(CHARACTER_SHADOW_DEFINE_NAME);
			const isShadowExtinction = variantName.includes(SHADOW_EXTINCTION_DEFINE_NAME);
			const shadowSource = isCharacterShadow || isShadowExtinction ? insertSkinnedShadowRegion(baseSource, this.#shadowRegion, isShadowExtinction) : baseSource;
			const fragmentShaderSource = this.readDrawnFragmentShaderSource(shadowSource).replace(/^(#version[^\n]*\n)/, `$1${defineText}`);
			const vertexShaderSource = this.readVariantVertexShaderSource(isLightmap ? insertSkinnedLightmapUv(this.#vertexShaderSource) : this.#vertexShaderSource, variantName);
			const drawnVertexShaderSource = isCharacterShadow ? insertSkinnedCharacterShadow(vertexShaderSource) : vertexShaderSource;
			shaderProgram = this.#commonRenderer !== null ? new ReferenceShaderProgram(this.#webGL2RenderingContext, drawnVertexShaderSource, fragmentShaderSource, this.#referenceUse) : new ShaderProgram(this.#webGL2RenderingContext, drawnVertexShaderSource, fragmentShaderSource);
			if (isShadowExtinction || variantName.includes("SHADOW_FILTER_PCSS")) {
				this.#shadowDepthReadPrograms.add(shaderProgram);
			}
			this.#filterShaderPrograms.set(variantName, shaderProgram);
		}
		return shaderProgram;
	}

	//==============================================================================
	// 지금 거르기의 변형 정의 이름. (원본에 그 이름이 없거나 pcf3x3 이면 null)
	//==============================================================================
	/**
	 * @param { string } [shadowFilter] - ShadowFilter. (기본은 지금 거르기)
	 * @returns { string | null } SHADOW_FILTER_HARD, SHADOW_FILTER_PCSS 나 null.
	 * @private
	 */
	readShadowFilterDefineName(shadowFilter = this.#shadowFilter) {
		let defineName = null;
		if (shadowFilter === ShadowFilter.hard) {
			defineName = "SHADOW_FILTER_HARD";
		}
		else if (shadowFilter === ShadowFilter.pcss16 || shadowFilter === ShadowFilter.pcss32) {
			defineName = "SHADOW_FILTER_PCSS";
		}
		if (defineName === null || !this.#fragmentShaderSource.includes(defineName)) {
			return null;
		}
		return defineName;
	}

	//==============================================================================
	// 그릴 때 쓸 본 패스 변형을 그리지 않고 미리 짓기. (유니티 ShaderVariantCollection.WarmUp 꼴)
	// - 본 패스와 그림자 깊이는 생성 때 짓는다. 처음 쓸 때 짓는 것은 해 그림자 거르기와 추가 빛과 환경의 변형이라 그것을 앞당긴다.
	// - 셰이더를 주지 않은 렌더러는 꼴 없이 그리는 몸을 짓는다. 꼴(디졸브, LOD 교차 페이드, 틴트)이나 모서리 어둠을 켠 몸은 addToDrawQueue 로 담은 줄을 getRenderer3D().prewarmDrawQueue 에 넘겨 짓는다.
	// - 지금 거르기(품질 단계를 따르면 지금 품질 값을 먼저 건다)와 shadowFilterList 의 거르기 가운데 원본에 그 변형이 있고 아직 짓지 않은 것을 칸으로 맡긴다.
	// - 칸은 걸음마다 SHADER_PREWARM_FINISH_PER_STEP 개까지 그 자리에서 짓는다. ShaderProgramPrewarmGroup 에 넣으면 그 update 의 시간 예산 안에서 짓는다. (HumanSkinRenderer 도 같다)
	//==============================================================================
	/**
	 * @param { Array<string> } [shadowFilterList] - 더 지을 거르기. (ShadowFilter 의 값, 품질 단계를 바꿀 때 쓸 것, 기본 빈 배열)
	 * @returns { ShaderProgramPrewarm } 미리 짓기의 진행. (isReady, wait, getProgress)
	 * @example <caption>그림자 품질 단계를 바꿀 때 쓸 PCSS 변형까지 미리 짓기</caption>
	 * import { SkinnedModelRenderer, ShadowFilter } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowFilter(ShadowFilter.hard);
	 * const prewarm = renderer.prewarm([ShadowFilter.pcss16]);
	 * prewarm.wait().then(() => {
	 * 	if (!prewarm.isReady() || prewarm.getTotalCount() !== 2) {
	 * 		throw new Error("skinned prewarm " + prewarm.getTotalCount());
	 * 	}
	 * });
	 */
	prewarm(shadowFilterList = []) {
		this.followQualitySettings();
		if (this.#commonRenderer !== null && !this.#referenceUse.isTouched && !this.isProgramCustomized()) {
			return this.prewarmCommon(shadowFilterList);
		}
		const unitList = [];
		// 프로브를 건 장면이면 프로브를 받는 변형도. (찍기 전이면 찍은 뒤의 것으로 본다)
		this.#drawLightmap = this.#isLightmapSupported ? this.#lightEnvironment.readLightmap(this.#lightmapIndex) : null;
		this.#drawLightProbes = this.#isEnvironmentSupported && this.#drawLightmap === null ? this.#lightEnvironment.getLightProbes() : null;
		const reflectionProbes = this.#isEnvironmentSupported && this.#lightEnvironment.isReflectionEnabled() ? this.#lightEnvironment.getReflectionProbes() : null;
		for (const drawReflectionProbes of reflectionProbes !== null ? [null, reflectionProbes] : [null]) {
			this.#drawReflectionProbes = drawReflectionProbes;
			for (const shadowFilter of [this.#shadowFilter, ...shadowFilterList]) {
				for (const materialVariantName of this.readPrewarmMaterialVariantNames()) {
					const variantName = joinVariantNames(this.readVariantName(shadowFilter), materialVariantName);
					if (variantName !== "" && !this.#filterShaderPrograms.has(variantName) && !unitList.includes(variantName)) {
						unitList.push(variantName);
					}
				}
			}
		}
		this.#drawReflectionProbes = null;
		this.#drawLightProbes = null;
		this.#drawLightmap = null;
		return new ShaderProgramPrewarm((pendingUnitList) => this.advancePrewarm(pendingUnitList), unitList);
	}

	//==============================================================================
	// 공통 길의 몸을 미리 짓기. (꼴 없이 그리는 몸, 거르기마다 한 칸이고 프로브를 건 장면이면 프로브를 비추는 몸까지, 모두 지은 거르기는 넣지 않는다)
	//==============================================================================
	/**
	 * @param { Array<string> } shadowFilterList - 더 지을 거르기.
	 * @returns { ShaderProgramPrewarm } 미리 짓기의 진행.
	 * @private
	 */
	prewarmCommon(shadowFilterList) {
		const commonRenderer = this.#commonRenderer;
		const lightmap = this.#lightEnvironment.readLightmap(this.#lightmapIndex);
		const unitList = [];
		for (const shadowFilter of new System.Set([this.#shadowFilter, ...shadowFilterList])) {
			const requestList = commonRenderer.readDirectBodyRequests(this.#prewarmMaterial, shadowFilter, lightmap).filter(({ request }) => !commonRenderer.isMeshProgramBuilt(request));
			if (requestList.length > 0) {
				unitList.push(requestList);
			}
		}
		return new ShaderProgramPrewarm((pendingUnitList) => {
			let finishBudget = SHADER_PREWARM_FINISH_PER_STEP;
			while (finishBudget > 0 && pendingUnitList.length > 0) {
				this.buildCommonPrograms(pendingUnitList.shift());
				finishBudget -= 1;
			}
			return pendingUnitList.length === 0;
		}, unitList);
	}

	//==============================================================================
	// 미리 짓기 한 걸음. (거르기 변형을 SHADER_PREWARM_FINISH_PER_STEP 개까지 그 자리에서 짓고 뺀다)
	//==============================================================================
	/**
	 * @param { Array<string> } unitList - prewarm 이 맡긴 변형 정의 이름. (끝낸 것은 이 배열에서 뺀다)
	 * @returns { boolean } 모두 끝났으면 true.
	 * @private
	 */
	advancePrewarm(unitList) {
		let finishBudget = SHADER_PREWARM_FINISH_PER_STEP;
		while (finishBudget > 0 && unitList.length > 0) {
			const variantName = unitList.shift();
			finishBudget -= 1;
			this.#referenceUse.isOwnUse = true;
			try {
				this.readFilterShaderProgram(variantName).getProgram(); // 참조 프로그램은 쓸 때 짓는 것이라 여기서 짓게 한다.
			}
			catch (error) {
				// 컨텍스트를 잃은 탓 같은 것은 그릴 때 다시 짓고 알린다.
			}
			finally {
				this.#referenceUse.isOwnUse = false;
			}
		}
		return unitList.length === 0;
	}

	//==============================================================================
	// 그림자 치우침 반지름 반환. (텍셀, 지금 거르기의 readShadowFilterRadius, 파생 렌더러의 셰이더 치우침을 같은 셈으로 맞출 때)
	//==============================================================================
	/**
	 * @returns { number } 반지름. (hard 1, 나머지 1.5)
	 */
	getShadowFilterRadius() {
		return readShadowFilterRadius(this.#shadowFilter);
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 카메라의 'Use settings from Render Pipeline Asset' 꼴)
	// - 스키닝 모델 렌더러가 따르는 항목은 shadowEnabled, shadowFilter, shadowPenetration(그림자 꿰뚫음) 셋이다. 다른 항목은 무시한다.
	// - true 면 다음 그리기 입구에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.shadowEnabled, QualityItem.shadowFilter, QualityItem.shadowPenetration)
	 * @param { boolean } isFollowing - 따를지.
	 */
	setQualityFollowing(item, isFollowing) {
		if (item === QualityItem.shadowFilter) {
			this.#isShadowFilterQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.shadowEnabled) {
			this.#isShadowEnabledQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.shadowPenetration) {
			this.#isShadowExtinctionQualityFollowing = isFollowing === true;
		}
		else {
			return;
		}
		if (this.#commonRenderer !== null) {
			this.#commonRenderer.setQualityFollowing(item, isFollowing);
		}
		if (isFollowing === true) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (스키닝 모델 렌더러가 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item === QualityItem.shadowFilter) {
			return this.#isShadowFilterQualityFollowing;
		}
		if (item === QualityItem.shadowEnabled) {
			return this.#isShadowEnabledQualityFollowing;
		}
		if (item === QualityItem.shadowPenetration) {
			return this.#isShadowExtinctionQualityFollowing;
		}
		return false;
	}

	//==============================================================================
	// 품질 설정 따르기. (그리기 입구에서 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		if (!this.#isShadowFilterQualityFollowing && !this.#isShadowEnabledQualityFollowing && !this.#isShadowExtinctionQualityFollowing) {
			return;
		}
		const qualitySettings = readEngineQualitySettings();
		if (qualitySettings === null) {
			return;
		}
		const changeSerial = qualitySettings.getChangeSerial();
		if (changeSerial === this.#appliedQualityChangeSerial) {
			return;
		}
		this.#appliedQualityChangeSerial = changeSerial;
		if (this.#isShadowFilterQualityFollowing) {
			this.applyShadowFilter(qualitySettings.getValue(QualityItem.shadowFilter));
		}
		if (this.#isShadowEnabledQualityFollowing) {
			this.#isShadowEnabled = qualitySettings.getValue(QualityItem.shadowEnabled) === true;
		}
		if (this.#isShadowExtinctionQualityFollowing) {
			this.#isShadowExtinctionEnabled = qualitySettings.getValue(QualityItem.shadowPenetration) === true;
		}
	}

	//==============================================================================
	// 그림자 강도 설정. (0 = 수신 안 함)
	//==============================================================================
	/**
	 * @param { number } shadowStrength 그림자 강도. (0 ~ 1, 기본 0)
	 */
	setShadowStrength(shadowStrength) {
		this.#shadowStrength = shadowStrength;
	}

	//==============================================================================
	// 태양 방향 설정. (면에서 해 쪽)
	// - 이름이 같은 LightEnvironment, ToonRenderer, ToonLightSet, ProceduralSky 의 setSunDirection([x, y, z])은 반대로 빛이 나아가는 쪽을 받는다.
	//   바꾸는 법: skinnedModelRenderer.setSunDirection(-x, -y, -z) 와 lightEnvironment.setSunDirection([x, y, z]) 가 같은 해다.
	//==============================================================================
	/**
	 * @param { number } x 표면에서 태양을 향하는 방향 X. (셰이더가 정규화한다, 기본 (0, 1, 0))
	 * @param { number } y 표면에서 태양을 향하는 방향 Y.
	 * @param { number } z 표면에서 태양을 향하는 방향 Z.
	 */
	setSunDirection(x, y, z) {
		this.#lightEnvironment.setSunDirection([-x, -y, -z]);
	}

	//==============================================================================
	// 장면 빛 반환. (해의 색, 하늘과 땅의 바탕빛, 채움 빛, 점광과 스포트라이트와 그 그림자, 고치면 다음 그리기부터 든다)
	// - 기본 PBR 셰이더("vanilla/lit")가 읽는다. 처음 값은 해 [1.15, 1.05, 0.9], 하늘 [0.52, 0.58, 0.66], 땅 [0.3, 0.33, 0.36] 이다.
	// - 해의 방향은 빛이 나아가는 쪽이라 setSunDirection(면에서 해 쪽)과 부호가 반대다.
	// - 점광 그림자는 ShadowAtlas 의 칸마다 게임이 drawDepth 로 드리우고 setShadowAtlas 로 준다. 해 그림자는 setShadowMap 이다. (장면 빛의 setShadowMap 은 읽지 않는다)
	//==============================================================================
	/**
	 * @returns { LightEnvironment } 장면 빛.
	 * @example <caption>노을빛 해와 점광 하나 아래 그리기</caption>
	 * import { SkinnedModelRenderer } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const lightEnvironment = renderer.getLightEnvironment();
	 * lightEnvironment.setLight([-0.8, -0.4, -0.3], [1.3, 0.8, 0.5], [0.4, 0.42, 0.55], [0.25, 0.22, 0.2]);
	 * lightEnvironment.setPointLights([{ position: [0, 1.5, 1], color: [1, 0.7, 0.4], intensity: 2, range: 6 }]);
	 * renderer.setSunDirection(0.8, 0.4, 0.3);
	 * if (lightEnvironment.getSunDirection()[0] !== -0.8 || lightEnvironment.getPointLightCount() !== 1) {
	 * 	throw new Error("light environment not stored");
	 * }
	 */
	getLightEnvironment() {
		return this.#lightEnvironment;
	}

	//==============================================================================
	// 안개 색 설정.
	//==============================================================================
	/**
	 * @param { number } red 안개 빨강. (0 ~ 1, 기본 0.8)
	 * @param { number } green 안개 초록. (0 ~ 1, 기본 0.85)
	 * @param { number } blue 안개 파랑. (0 ~ 1, 기본 0.92)
	 */
	setFogColor(red, green, blue) {
		this.#fogColor = [red, green, blue];
		this.applyCommonFog();
	}

	//==============================================================================
	// 안개 거리 범위 설정.
	//==============================================================================
	/**
	 * @param { number } startDistance 안개가 끼기 시작하는 카메라 거리. (월드 단위, 기본 55)
	 * @param { number } endDistance 안개가 다 덮는 카메라 거리. (월드 단위, 기본 250)
	 */
	setFogRange(startDistance, endDistance) {
		this.#fogRange = [startDistance, endDistance];
		this.applyCommonFog();
	}

	//==============================================================================
	// 그리는 셰이더 반환. (기본은 "vanilla/lit", HumanSkinRenderer 는 "vanilla/skin", 대체 소스로 지었으면 null)
	//==============================================================================
	/**
	 * @returns { Shader | null } 셰이더.
	 * @example
	 * import { SkinnedModelRenderer, ShaderLibrary } from "./vanilla.js";
	 * const renderer = new SkinnedModelRenderer(document.createElement("canvas").getContext("webgl2"));
	 * if (renderer.getShader() !== ShaderLibrary.find("vanilla/lit")) {
	 * 	throw new Error("unexpected shader");
	 * }
	 */
	getShader() {
		return this.#shader;
	}

	//==============================================================================
	// 셰이더 프로그램 반환. (스키닝 PBR 템플릿)
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 본 패스 셰이딩 프로그램.
	 */
	getShaderProgram() {
		return this.#shaderProgram;
	}

	//==============================================================================
	// 깊이 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 깊이 전용 스키닝 프로그램.
	 */
	getDepthShaderProgram() {
		return this.#depthShaderProgram;
	}

	//==============================================================================
	// 와이어프레임 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 와이어프레임 스키닝 프로그램.
	 */
	getWireframeShaderProgram() {
		return this.#wireframeShaderProgram;
	}

	//==============================================================================
	// 프로그램이 읽는 꼭짓점 꼴. (SkinnedModel.readVertexLayout 을 프로그램마다 한 번 읽어 담아 둔다, 표준 꼴이면 null)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 그릴 프로그램.
	 * @returns { object | null } 꼴. (SkinnedModel.readDrawableVertexArray 에 넘긴다)
	 * @private
	 */
	readVertexLayout(shaderProgram) {
		if (this.#vertexLayoutTable.has(shaderProgram)) {
			return this.#vertexLayoutTable.get(shaderProgram);
		}
		const vertexLayout = SkinnedModel.readVertexLayout(shaderProgram);
		this.#vertexLayoutTable.set(shaderProgram, vertexLayout);
		return vertexLayout;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 렌더링 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 빈 그림자 텍스처 반환. (그림자를 받지 않을 때 섀도우 유닛에 묶는 1x1 비교 깊이 텍스처, 파생 렌더러가 같이 쓴다)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 1x1 비교 깊이 텍스처.
	 */
	getEmptyShadowTexture() {
		return this.#emptyShadowTexture;
	}
}
