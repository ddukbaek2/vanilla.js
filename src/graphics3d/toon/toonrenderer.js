//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../../base/matrix4.js";
import { Vector3 } from "../../base/vector3.js";
import { ShaderProgram, reportShaderBuildFailure } from "../../core/graphic/shaderprogram.js";
import { WebGLStateCache } from "../../core/graphic/webglstatecache.js";
import { isTwoChannelTexture } from "../../core/graphic/compressedtexture.js";
import { FrameProfiler } from "../../core/graphic/frameprofiler.js";
import { JOINT_BLOCK_GLSL, JOINT_BLOCK_MAXIMUM, MORPH_WEIGHT_VECTOR_COUNT } from "../jointblock.js";
import { MORPH_TARGET_MAXIMUM } from "../skinnedmodel.js";
import { ColorSpace, readEngineColorSpace, addColorSpaceDefine } from "../../core/graphic/colorspace.js";
import { ToonLightSet, TOON_MAXIMUM_POINT_LIGHTS } from "./toonlightset.js";
import { TOON_MAXIMUM_BAND_STEPS, TOON_MAXIMUM_SPECULAR_RAMP_STEPS } from "./toonlightresponse.js";
import { createRelativeLightViewProjectionMatrix, DEFAULT_SHADOW_DEPTH_BIAS, DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS, DEFAULT_SHADOW_NORMAL_BIAS, writeShadowBias, readShadowDepthRange, readShadowFilterRadius, readShadowFilterSettings, writeShadowFilterSettings, createShadowDepthSampler, SHADOW_PCSS_GLSL, LOCAL_SHADOW_GLSL } from "../shadowmap.js";
export { readShadowBias } from "../shadowmap.js"; // 옛 자리에서도 같은 함수.
import { CHARACTER_SHADOW_DEFINE_GLSL, CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, CHARACTER_SHADOW_VERTEX_BODY_GLSL, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL, SHADOW_EXTINCTION_DEFINE_GLSL, SHADOW_REGION_GLSL } from "../shadowregion.js";
import { QualityItem, ShadowFilter, readEngineQualitySettings } from "../../core/qualitysettings.js";
import { ToonMaterial, ToonBlendMode, ToonMatcapBlend, ToonShadeColorBlend, ToonSunDirectionSpace, ToonSunDirectionBlend, ToonVertexDetailChannel, ToonOutlineBaseColorMode } from "./toonmaterial.js";
import { readUvMotion, readUvMotionMaskTexture, UV_MOTION_FLOAT_COUNT, UV_MOTION_GLSL, UV_MOTION_VERTEX_GLSL, writeUvMotionUniformValues } from "./toonuvmotion.js";
import { DISSOLVE_FRAGMENT_GLSL, DISSOLVE_SAMPLER_GLSL, DISSOLVE_UNIFORM_FLOAT_COUNT, DISSOLVE_UNIFORM_NAMES, DISSOLVE_VERTEX_BODY_GLSL, DISSOLVE_VERTEX_HEAD_GLSL, readDissolveAmount, readDissolveMaskTexture, readDissolveModeIndex, writeDissolveUniformValues } from "./toondissolve.js";
import { IndirectMode, readMaterialChunk, Shader, ShaderLibrary, ShaderPass, SHADER_MAXIMUM_SAMPLERS, SHADER_VARIANT_KEY_SCALE } from "../shader.js";
import { Renderer3D, updateInstancePointLightCells, insertInstanceMatrix, uploadInstanceValues, drawTriangleRange, isMirroredMesh, readHypot, readMaximumScale, isSameNumber, createBlockCache, writeInstanceBufferSphere, FRAME_BLOCK_BINDING, ATTRIBUTE_LOCATIONS_3D, MORPH_TEXTURE_UNIT, MATERIAL_BLOCK_BINDING, uploadLightEnvironment, clearBakedLightUniforms, DRAW_BOUNDS_UNKNOWN, DRAW_BOUNDS_MODEL, DRAW_BOUNDS_INSTANCE_DATA, DRAW_BOUNDS_INSTANCE_BUFFER, LIGHT_UPLOAD_NO_POINT_LIGHTS, LIGHT_UPLOAD_NO_POINT_SPOT, LIGHT_UPLOAD_NO_POINT_DECAY, LIGHT_UPLOAD_NO_POINT_RANGE, uploadPointLights, writeTransformedSphere } from "../renderer3d.js";
export { readInstanceBufferSphere, writeInstanceBufferSphere } from "../renderer3d.js"; // 옛 자리에서도 같은 함수. (인스턴스 버퍼 경계 구는 Renderer3D 로 옮겼다)
import { ShaderProgramCache, ShaderProgramPrewarm, SHADER_PREWARM_FINISH_PER_STEP } from "../shaderprogramcache.js";
import { readDepthNormalsProgramSources } from "../screenoutline.js"; // depthNormals 패스의 소스. (선의 판 프로그램, 소스를 지을 때만 부른다)
import "../meshshaders.js"; // LitMaterial 과 SkinMaterial 과 UnlitMaterial 의 메시 꼴 셰이더 등록. (이 모듈의 셰이더 조각을 소스를 지을 때 읽는다)
import { CullMode, IndirectSource, readDrawCullMode, readItemRenderQueue, readRenderQueueValue } from "../materialbase.js";
import { findDrawableOptions, writeSkinnedDrawOptions } from "../skinnedmodelmesh.js";
import { COMPARE_FUNCTION_ALWAYS_INDEX, COMPARE_FUNCTION_LESS_EQUAL_INDEX, CompareFunction, StencilOperation, StencilState, readCompareFunctionIndex, readStencilOperationBits, readStencilValueBits, replaceStencilPassOperation } from "../stencilstate.js";
import { HAIR_SHADOW_STENCIL_BIT, HairShadowTarget } from "../hairshadow.js";
import { EnvironmentBlockBuffer, ENVIRONMENT_IRRADIANCE_GLSL, ENVIRONMENT_REFLECTION_SAMPLER_NAME, ENVIRONMENT_REFLECTION_TEXTURE_UNIT, isProbeEnvironmentBlockUsed, LIGHT_PROBE_IRRADIANCE_GLSL, LIGHT_PROBE_VALUES_NAME, LIGHTMAP_DIRECTION_GLSL, LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_TEXTURE_UNIT, LIGHTMAP_PLAIN_GLSL, LIGHTMAP_SAMPLER_NAME, LIGHTMAP_SCALE_OFFSET_NAME, LIGHTMAP_SETTINGS_NAME, LIGHTMAP_TEXTURE_UNIT, readLightmapGlsl, REFLECTION_PROBE_SAMPLER_NAME, REFLECTION_PROBE_TEXTURE_UNIT, REFLECTION_PROBE_VALUES_NAME } from "../environmentlight.js";
import { REFLECTION_PROBE_FLOAT_COUNT } from "../reflectionprobe.js";
import { SkyRenderer } from "../skyrenderer.js";
import { liftSurfaceFields, rewriteSurfaceChunks } from "../surfacefield.js";
import { BAKED_FILL_BIT, BAKED_SUN_BIT } from "../lightenvironment.js";
import { PointLightList, POINT_LIGHT_LIST_ATTRIBUTE_LOCATION } from "../pointlightlist.js";


/**
 * @example <caption>그늘, 림, 하이라이트, 점광과 스포트라이트를 걸고 한 프레임 그리기</caption>
 * import { ToonRenderer, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createTranslation(0, 0.5, 0), "#f0c8a0", { hasOutline: true });
 * builder.addPart(createBoxGeometry(3, 0.1, 3), Matrix4.createTranslation(0, -0.05, 0), "#708090", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.setShade({ step: 0.5, feather: 0.02, color: [0.6, 0.55, 0.75], secondStep: 0.2, secondFeather: 0.02, secondColor: [0.4, 0.36, 0.55], isHalfLambert: true });
 * renderer.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 1);
 * renderer.setSpecular(0.6, 64, 0, [1, 1, 1]);
 * renderer.setPointLights([
 * 	{ position: [1.5, 1.5, 1], color: [1, 0.7, 0.4], intensity: 2, range: 5 },
 * 	{ position: [0, 3, 0], color: [0.6, 0.8, 1], intensity: 3, range: 6, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6 },
 * ]);
 * const matcapTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([60, 60, 70, 255, 255, 255, 255, 255, 60, 60, 70, 255, 160, 160, 180, 255]) }, { isMipmapped: false, isRepeated: false });
 * const viewMatrix = Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0.4, 0), Vector3.create(0, 1, 0));
 * const projectionMatrix = Matrix4.createPerspective(Math.PI / 4, 1, 0.1, 100);
 * renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { receivesShadow: false, specularScale: 1.5, matcapTexture: matcapTexture, matcapStrength: 0.5 });
 * renderer.endFrame();
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 한 모형이 쓰는 뼈대 수의 상한. (셰이더의 유니폼 배열 크기, 엔진 SkinnedModelRenderer 와 같은 96)
export const TOON_MAXIMUM_JOINTS = JOINT_BLOCK_MAXIMUM;

// 한 모형이 쓰는 모프 타깃 수의 상한. (셰이더의 가중치 배열 크기, 엔진 SkinnedModel 과 같은 96, 넘는 타깃은 올리지 않는다)
export const TOON_MAXIMUM_MORPH_TARGETS = MORPH_TARGET_MAXIMUM;

// 인스턴스 하나의 수 개수. (행렬 16, 틴트 4)
// - 행렬은 아핀 3x4 로 읽는다. 아래 줄 네 칸(원소 3, 7, 11, 15)은 인스턴스 빛남(sRGB r, g, b 와 선형 세기)이다. (Godot MultiMesh, 유니티 BatchRendererGroup 의 3x4 행렬 꼴)
//   Matrix4 원소를 그대로 담으면 아래 줄이 0, 0, 0, 1 이라 빛남이 없다.
export const TOON_INSTANCE_FLOAT_COUNT = 20;

// 텍스처 유닛. (점광 그림자 아틀라스 0, 램프, 매트캡, 해 그림자, 바탕색, 빛남, 데칼, 천사 고리, 머티리얼 텍스처는 8 부터 15 까지)
// - 유닛 0 은 엔진 2D 가 기억하는 유닛이라 beginFrame 이 묶음을 적어 두고 endFrame 이 돌린다.
const LOCAL_SHADOW_TEXTURE_UNIT = 0;
const RAMP_TEXTURE_UNIT = 1;
const MATCAP_TEXTURE_UNIT = 2;
const SHADOW_TEXTURE_UNIT = 3;
const BASE_COLOR_TEXTURE_UNIT = 4;
const EMISSIVE_TEXTURE_UNIT = 5;
const DECAL_TEXTURE_UNIT = 6;
const ANGEL_RING_TEXTURE_UNIT = 7;
const FIRST_MATERIAL_TEXTURE_UNIT = 8;
// 모서리 어둠(화면 공간 AO) 텍스처 유닛. (조각 셰이더 유닛 16 개를 머티리얼까지 다 쓰므로 그 뒤, WebGL2 가 보장하는 합친 유닛 32 안)
const AMBIENT_OCCLUSION_TEXTURE_UNIT = 16;
// 노멀 맵 텍스처 유닛. (normalTexture 를 준 그리기만 묶는다. 안 쓰는 그리기는 기능 비트로 샘플러가 프로그램에서 빠진다)
const NORMAL_TEXTURE_UNIT = 17;
// 마스크 텍스처 유닛. (maskTexture 를 준 그리기만 묶는다. 안 쓰는 그리기는 기능 비트로 샘플러가 프로그램에서 빠진다)
const MASK_TEXTURE_UNIT = 18;
// 그늘 색 텍스처, 얼굴 그림자 맵, 컨트롤 텍스처 유닛. (준 그리기만 묶는다. 안 쓰는 그리기는 기능 비트로 샘플러가 프로그램에서 빠진다)
// - 컨트롤 텍스처는 채널마다 다른 값을 묶은 한 장이다. (R 머리카락 하이라이트 이동, G 램프 줄 고르기, B 시차 높이, A 디졸브 마스크, 유니티 HDRP Mask Map 처럼 채널을 묶는 꼴)
//   hairShiftTexture 는 컨트롤 텍스처의 R 과 hairShiftScale 1 로 그린다. (같은 유닛, 같은 셈)
const SHADE_COLOR_TEXTURE_UNIT = 19;
const FACE_SHADOW_TEXTURE_UNIT = 20;
const CONTROL_TEXTURE_UNIT = 21;
// 매트캡 전용 노멀 맵 유닛. (matcapNormalTexture 를 매트캡 텍스처와 같이 준 그리기만 묶는다. 안 쓰는 그리기는 그 갈래를 넣지 않은 몸이라 샘플러가 없다, 22 는 모프 타깃)
const MATCAP_NORMAL_TEXTURE_UNIT = 23;
// 해칭 텍스처 유닛. (hatchingTexture 를 준 그리기만 묶는다. 안 쓰는 그리기는 그 갈래를 넣지 않은 몸이라 샘플러가 없다, 22 는 모프 타깃)
const HATCHING_TEXTURE_UNIT = 24;
// 바깥선 굵기 텍스처(정점 셰이더)와 바깥선 색 텍스처(조각 셰이더) 유닛. (준 그리기만 묶는다. 안 쓰는 그리기는 그 바깥선 갈래를 넣지 않은 바깥선이라 샘플러가 없다, 25, 26 은 환경 반사와 반사 프로브)
const OUTLINE_WIDTH_TEXTURE_UNIT = 27;
const OUTLINE_COLOR_TEXTURE_UNIT = 28;
// 머리카락 깊이 판 유닛. (화면 공간 앞머리 그림자 프로그램만 읽는다, 바깥선 굵기와 라이트맵은 제 그리기 앞에 다시 묶는다)
const HAIR_DEPTH_TEXTURE_UNIT = 27;
// 텍스처 좌표 움직임의 마스크 유닛. (uvMotion 을 준 그리기만 묶는다. 안 쓰는 그리기는 그 갈래를 넣지 않은 프로그램이라 샘플러가 없다)
const UV_MOTION_MASK_TEXTURE_UNIT = 29;
// 셰이더를 든 재질(LitMaterial, UnlitMaterial)의 텍스처 유닛. (셰이더의 샘플러 목록 차례로 준다, 바탕색은 알파 시험 그림자 깊이와 같은 유닛, 툰 그리기는 자기 텍스처를 다시 묶어 겹쳐도 된다)
const MESH_TEXTURE_UNIT_LIST = [BASE_COLOR_TEXTURE_UNIT, EMISSIVE_TEXTURE_UNIT, DECAL_TEXTURE_UNIT, ANGEL_RING_TEXTURE_UNIT, NORMAL_TEXTURE_UNIT, MASK_TEXTURE_UNIT, SHADE_COLOR_TEXTURE_UNIT, FACE_SHADOW_TEXTURE_UNIT, CONTROL_TEXTURE_UNIT, MATCAP_NORMAL_TEXTURE_UNIT, HATCHING_TEXTURE_UNIT, RAMP_TEXTURE_UNIT, MATCAP_TEXTURE_UNIT];
// 모프 가중치를 쓰지 않는 것으로 보는 크기. (셰이더 applyMorphTargets 가 건너뛰는 값과 같다)
const MORPH_WEIGHT_EPSILON = 0.0001;
// 장면 빛의 색에 곱할 π. (32 비트, litshader.js 의 LIT_PI 와 같은 수)
const LIGHT_COLOR_SCALE = System.Math.fround(3.14159265);

// 머티리얼이 그리기마다 묶을 수 있는 텍스처 수의 상한. (유닛 8 ~ 15)
export const TOON_MAXIMUM_MATERIAL_TEXTURES = 8;

// 어트리뷰트 자리. (옛 이름, Renderer3D 의 ATTRIBUTE_LOCATIONS_3D 와 같은 객체)
export const TOON_ATTRIBUTE_LOCATIONS = ATTRIBUTE_LOCATIONS_3D;

/**
 * 그리기의 프로그램 종류. (onBeforeDraw 의 셋째 인자)
 * @example <caption>몸 프로그램에만 머티리얼 유니폼 쓰기</caption>
 * import { ToonRenderer, ToonMaterial, ToonProgramKind, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const material = new ToonMaterial({ name: "pulse", uniformChunk: "uniform float pulse;", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.emission += vec3(pulse); }" });
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#d06060", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), {
 * 	material: material,
 * 	onBeforeDraw: (program, context, kind) => {
 * 		if (kind === ToonProgramKind.solid) {
 * 			context.uniform1f(program.getUniformLocation("pulse"), 0.3);
 * 		}
 * 	},
 * });
 * renderer.endFrame();
 */
export const ToonProgramKind = System.Object.freeze({
	solid: "solid", // 몸.
	outline: "outline", // 바깥선 껍데기.
	depth: "depth", // 그림자 깊이.
	fakeShadow: "fakeShadow", // 가짜 그림자. (메시 길의 앞머리 그림자도)
	hairShadow: "hairShadow", // 화면 공간 앞머리 그림자.
});

// 프레임 블록. (프로그램마다 올리던 프레임 값을 std140 블록 하나로, 패스마다 한 번 올리고 바인딩 2 에 묶는다, 차례와 자리는 writeFrameBlockValues)
// - 몸, 바깥선, 깊이 프로그램의 정점과 조각 셰이더가 모두 같은 선언을 쓴다. (float 배열은 std140 에서 칸마다 vec4 자리)
export const FRAME_BLOCK_CHUNK = `layout(std140) uniform ToonFrame {
	mat4 viewProjectionMatrix;
	mat4 lightViewProjectionMatrix;
	vec4 cameraPosition;
	vec3 cameraForward;
	float hdrOutput;
	mat3 viewRotation;
	vec3 outlineDistanceScale;
	float shadowEnabled;
	vec2 cameraRoll;
	vec2 outlineFadeDistance;
	float shadowStrength;
	float shadowTexelSize;
	vec2 ambientOcclusionOrigin;
	vec4 localShadowAtlas;
	vec4 localShadowPositions[4];
	vec4 localShadowForwards[4];
	vec4 localShadowUps[4];
	float localShadowTiles[4];
	float pointLightShadowSlots[8];
	vec4 shadowBias;
	float ambientOcclusionDirectLightingStrength;
	float frameTime;
	vec4 shadowFilterSettings;
};
`;

// 세 정점 셰이더의 머리. (몸에만 있는 어트리뷰트도 모두 적는다, 바깥선 버텍스 어레이에 없는 것은 기본값으로 읽힘)
export const VERTEX_HEAD_CHUNK = `#version 300 es
in vec3 vertexPosition;
in vec3 vertexNormal;
in vec3 vertexColor;
in vec2 vertexMaterial;
in vec4 vertexDetail;
in vec4 vertexUv;
`;

// 꼭짓점을 본으로 움직이고 인스턴스 행렬을 고르는 셰이더 조각.
// - instanced: 0 이면 인스턴스 아님, 1 이면 인스턴스 행렬과 틴트, 2 면 인스턴스 틴트만(모형 행렬은 유니폼).
// - instanceOrigin 은 영구 인스턴스 버퍼의 행렬에 더할 옮김이다. (카메라 상대 렌더링과 worldOffset, 쓰지 않으면 쓰지 않아 0)
// - 인스턴스 행렬은 아핀 3x4 로 짓고, 네 열의 w(행렬의 아래 줄)는 인스턴스 빛남으로 읽는다. (TOON_INSTANCE_FLOAT_COUNT 머리말)
export const VERTEX_COMMON_CHUNK = `in vec4 vertexJoints;
in vec4 vertexWeights;
in vec4 instanceMatrix0;
in vec4 instanceMatrix1;
in vec4 instanceMatrix2;
in vec4 instanceMatrix3;
in vec4 instanceTint;
${JOINT_BLOCK_GLSL}
uniform float skinned;
uniform float instanced;
uniform mat4 modelMatrix;
uniform vec3 instanceOrigin;
mat4 readSkinMatrix() {
	if (skinned < 0.5) {
		return mat4(1.0);
	}
	return jointMatrices[int(vertexJoints.x)] * vertexWeights.x + jointMatrices[int(vertexJoints.y)] * vertexWeights.y + jointMatrices[int(vertexJoints.z)] * vertexWeights.z + jointMatrices[int(vertexJoints.w)] * vertexWeights.w;
}
mat4 readModelMatrix() {
	if (instanced < 0.5 || instanced > 1.5) {
		return modelMatrix;
	}
	return mat4(vec4(instanceMatrix0.xyz, 0.0), vec4(instanceMatrix1.xyz, 0.0), vec4(instanceMatrix2.xyz, 0.0), vec4(instanceMatrix3.xyz + instanceOrigin, 1.0));
}
vec4 readInstanceTint() {
	if (instanced < 0.5) {
		return vec4(1.0);
	}
	return instanceTint;
}
vec4 readInstanceEmissive() {
	if (instanced < 0.5 || instanced > 1.5) {
		return vec4(0.0);
	}
	return vec4(instanceMatrix0.w, instanceMatrix1.w, instanceMatrix2.w, instanceMatrix3.w);
}
`;

// 모프 타깃 GLSL. (세 정점 셰이더와 화면 공간 바깥선의 선의 판에 넣는다, 엔진 MORPH_GLSL 과 같은 이름, 텍스처 꼴, 셈)
// - 텍스처는 SkinnedModel.buildMorphTexelData 의 꼴이다. (텍셀 자리 = 모프 꼭짓점 번호, 타깃 블록 = [위치 행들][노멀 행들] 차례, RGBA32F)
// - 모형의 꼭짓점 가운데 모프 델타가 있는 범위(morphFirstVertex 부터 morphVertexCount 개)만 텍스처에 담는다. 범위 밖 꼭짓점은 그대로다. (얼굴만 표정이 있는 캐릭터의 몸, 머리카락 꼭짓점이 텍스처를 차지하지 않는다)
// - 정점 셰이더의 샘플러 기본 정밀도는 lowp 라(GLSL ES 3.00 4.5.4) highp 로 적는다. (델타를 실수 그대로 읽게)
// - TOON_MORPH 를 정의하므로 머티리얼 정점 조각이 #ifdef TOON_MORPH 로 가를 수 있다.
export const TOON_MORPH_GLSL = `#define TOON_MORPH
uniform highp sampler2D morphTexture;
uniform int morphTargetCount;
uniform int morphRowsPerTarget;
uniform int morphTextureWidth;
uniform int morphFirstVertex;
uniform int morphVertexCount;
uniform vec4 morphWeights[${MORPH_WEIGHT_VECTOR_COUNT}];
vec3 fetchMorphDelta(int blockRow, int vertexIndex) {
	int texelX = vertexIndex % morphTextureWidth;
	int texelY = blockRow + vertexIndex / morphTextureWidth;
	return texelFetch(morphTexture, ivec2(texelX, texelY), 0).xyz;
}
void applyMorphTargets(inout vec3 position, inout vec3 normal) {
	int vertexIndex = gl_VertexID - morphFirstVertex;
	if (vertexIndex < 0 || vertexIndex >= morphVertexCount) {
		return;
	}
	for (int targetIndex = 0; targetIndex < morphTargetCount; ++targetIndex) {
		float weight = morphWeights[targetIndex >> 2][targetIndex & 3];
		if (abs(weight) < 0.0001) {
			continue;
		}
		int blockRow = targetIndex * 2 * morphRowsPerTarget;
		position += weight * fetchMorphDelta(blockRow, vertexIndex);
		normal += weight * fetchMorphDelta(blockRow + morphRowsPerTarget, vertexIndex);
	}
}
`;

//==============================================================================
// 정점 조각이 고칠 꼭짓점의 셰이더 조각 짓기. (월드로 옮기기 전)
// - isMorphed 면 꼭짓점을 읽자마자 모프 타깃을 건다. (머티리얼 정점 조각과 뼈대보다 먼저, glTF 와 엔진 SkinnedModel 처럼 모프 뒤 스키닝)
//   몸, 바깥선 껍데기, 그림자 깊이 셰이더가 모두 이 readVertex 를 쓰니 한 자리에서 셋에 같이 걸린다. 껍데기의 localNormal 은 미는 쪽이다.
// - isMorphed 가 false 면 모프를 넣기 전과 글이 바이트까지 같다.
//==============================================================================
/**
 * @param { boolean } isMorphed - 모프 타깃을 걸지.
 * @returns { string } ToonVertex 와 readVertex 의 셰이더 조각.
 */
function readVertexStructChunk(isMorphed) {
	return `struct ToonVertex {
	vec3 localPosition;
	vec3 localNormal;
	vec3 color;
	vec2 material;
	vec4 detail;
	vec2 uv;
	vec2 uv1;
	vec4 tint;
	vec4 emissive;
	mat4 modelMatrix;
};
ToonVertex readVertex() {
	ToonVertex vertex;
	vertex.localPosition = vertexPosition;
	vertex.localNormal = vertexNormal;
${isMorphed ? "\tapplyMorphTargets(vertex.localPosition, vertex.localNormal);\n" : ""}	vertex.color = vertexColor;
	vertex.material = vertexMaterial;
	vertex.detail = vertexDetail;
	vertex.uv = vertexUv.xy;
	vertex.uv1 = vertexUv.zw;
	vertex.tint = readInstanceTint();
	vertex.emissive = readInstanceEmissive();
	vertex.modelMatrix = readModelMatrix();
	return vertex;
}
`;
}
export const VERTEX_STRUCT_CHUNK = readVertexStructChunk(false);
// 인스턴스 행렬 조각을 넣는 자리. (insertInstanceMatrix, 위 조각의 글)
export const INSTANCE_MATRIX_HEAD_ANCHOR = "struct ToonVertex {";
export const INSTANCE_MATRIX_TEXT = "readModelMatrix()";
export const INSTANCE_MATRIX_POSITION = "vertex.localPosition";
export const MORPH_VERTEX_STRUCT_CHUNK = readVertexStructChunk(true); // 모프 타깃을 거는 판. (TOON_MORPH_GLSL 뒤에 둔다)

// 머티리얼에 조각이 없을 때의 빈 함수.
export const DEFAULT_VERTEX_CHUNK = `void applyVertex(inout ToonVertex vertex) {
}
`;
const DEFAULT_SURFACE_CHUNK = `void applySurface(inout ToonSurface surface) {
}
`;
const DEFAULT_LIGHT_CHUNK = `void applyLight(ToonSurface surface, inout ToonLighting lighting) {
}
`;

// 몸을 그리는 정점 셰이더의 몸통.
export const SOLID_VERTEX_BODY = `out vec3 worldPosition;
out vec3 localPosition;
out vec3 worldNormal;
out vec3 surfaceColor;
out vec2 surfaceMaterial;
out vec4 surfaceDetail;
out vec2 surfaceUv;
out vec2 surfaceUv1;
out vec4 surfaceTint;
out vec4 surfaceEmissive;
out vec4 lightSpacePosition;
void main() {
	ToonVertex vertex = readVertex();
	applyVertex(vertex);
	mat4 skinMatrix = readSkinMatrix();
	mat4 objectMatrix = vertex.modelMatrix;
	vec4 position = objectMatrix * skinMatrix * vec4(vertex.localPosition, 1.0);
	worldPosition = position.xyz;
	localPosition = vertex.localPosition;
	worldNormal = normalize(transpose(inverse(mat3(objectMatrix) * mat3(skinMatrix))) * vertex.localNormal);
	surfaceColor = vertex.color;
	surfaceMaterial = vertex.material;
	surfaceDetail = vertex.detail;
	surfaceUv = vertex.uv;
	surfaceUv1 = vertex.uv1;
	surfaceTint = vertex.tint;
	surfaceEmissive = vertex.emissive;
	// 해 그림자 치우침. (노멀 쪽으로 밀어 읽고, 깊이와 기울기 비례 몫만큼 빛 쪽으로 당겨 견준다, shadowBias 는 x 깊이, y 노멀 월드 거리, z 기울기 깊이, w 기울기 상한)
	vec3 shadowLightDirection = normalize(vec3(lightViewProjectionMatrix[0][2], lightViewProjectionMatrix[1][2], lightViewProjectionMatrix[2][2]));
	float shadowCosine = clamp(abs(dot(worldNormal, shadowLightDirection)), 0.0001, 1.0);
	float shadowSlope = min(sqrt(1.0 - shadowCosine * shadowCosine) / shadowCosine, shadowBias.w);
	lightSpacePosition = lightViewProjectionMatrix * vec4(position.xyz + worldNormal * shadowBias.y, 1.0);
	lightSpacePosition.z -= 2.0 * (shadowBias.x + shadowBias.z * shadowSlope) * lightSpacePosition.w;
	gl_Position = viewProjectionMatrix * position;
}
`;

// 몸 조각 셰이더의 기능 갈래. (유니폼으로 켜고 끄던 갈래를 컴파일 때 지울 수 있다. 정의가 없으면 예전과 같은 유니폼 갈래이고, TOON_NO_* 를 정의하면 그 갈래의 글이 프로그램에서 빠진다)
//   쓰지 않는 갈래의 글은 건너뛰어도 프로그램 크기와 레지스터 몫을 차지해 화소마다 비용이 든다. (아이폰 SE2 에서 안 쓰는 갈래를 지우면 같은 화면이 빨랐다, HANDOFF 의 값)
const SOLID_FEATURE_CHUNK = `#ifdef TOON_NO_BASE_TEXTURE
#define TOON_USES_BASE_TEXTURE false
#else
#define TOON_USES_BASE_TEXTURE (textureEnabled.x > 0.5)
#endif
#ifdef TOON_NO_EMISSIVE_TEXTURE
#define TOON_USES_EMISSIVE_TEXTURE false
#else
#define TOON_USES_EMISSIVE_TEXTURE (textureEnabled.y > 0.5)
#endif
#ifdef TOON_NO_DECAL_TEXTURE
#define TOON_USES_DECAL_TEXTURE false
#else
#define TOON_USES_DECAL_TEXTURE (textureEnabled.z > 0.5)
#endif
#ifdef TOON_NO_MATCAP
#define TOON_USES_MATCAP false
#else
#define TOON_USES_MATCAP (matcapSettings.x > 0.5)
#endif
#ifdef TOON_NO_ANGEL_RING
#define TOON_USES_ANGEL_RING false
#else
#define TOON_USES_ANGEL_RING (angelRingSettings.x > 0.5)
#endif
#ifdef TOON_NO_RAMP_TEXTURE
#define TOON_USES_RAMP_TEXTURE false
#else
#define TOON_USES_RAMP_TEXTURE (rampTextureEnabled > 0.5)
#endif
#ifdef TOON_NO_SHADE_STOPS
#define TOON_USES_SHADE_STOPS false
#else
#define TOON_USES_SHADE_STOPS (shadeStopCount >= 2)
#endif
#ifdef TOON_NO_SHADOW
#define TOON_USES_SHADOW false
#else
#define TOON_USES_SHADOW (receivesShadow > 0.5)
#endif
#ifdef TOON_NO_INTENSITY_LIMIT
#define TOON_USES_INTENSITY_LIMIT false
#else
#define TOON_USES_INTENSITY_LIMIT (lightIntensityLimit > 0.5)
#endif
#ifdef TOON_NO_RIM
#define TOON_USES_RIM false
#else
#define TOON_USES_RIM (rimLight.a > 0.0)
#endif
#ifdef TOON_NO_SHADE_RIM
#define TOON_USES_SHADE_RIM false
#else
#define TOON_USES_SHADE_RIM (shadeRimLight.a > 0.0)
#endif
#ifdef TOON_NO_NORMAL_MAP
#define TOON_USES_NORMAL_MAP false
#else
#define TOON_USES_NORMAL_MAP (normalSettings.x > 0.5)
#endif
#ifdef TOON_NO_BOX_PROJECTION
#define TOON_USES_BOX_PROJECTION false
#else
#define TOON_USES_BOX_PROJECTION (normalSettings.z > 0.0)
#endif
#ifdef TOON_NO_MASK_TEXTURE
#define TOON_USES_MASK_TEXTURE false
#else
#define TOON_USES_MASK_TEXTURE (surfaceSettings.x > 0.5)
#endif
#ifdef TOON_NO_SHADE_COLOR_TEXTURE
#define TOON_USES_SHADE_COLOR_TEXTURE false
#else
#define TOON_USES_SHADE_COLOR_TEXTURE (surfaceSettings.z > 0.5)
#endif
#ifdef TOON_NO_FACE_SHADOW_TEXTURE
#define TOON_USES_FACE_SHADOW_TEXTURE false
#else
#define TOON_USES_FACE_SHADOW_TEXTURE (faceRightSettings.w > 0.5)
#endif
#ifdef TOON_NO_HAIR_HIGHLIGHT
#define TOON_USES_HAIR_HIGHLIGHT false
#else
#define TOON_USES_HAIR_HIGHLIGHT (hairHighlightColor.w > 0.0 || hairHighlightSecondaryColor.w > 0.0)
#endif
#ifdef TOON_NO_HAIR_SHIFT_TEXTURE
#define TOON_USES_HAIR_SHIFT_TEXTURE false
#else
#define TOON_USES_HAIR_SHIFT_TEXTURE (hairHighlightSettings.z != 0.0)
#endif
#ifdef TOON_NO_POINT_SPOT
#define TOON_USES_POINT_SPOT false
#else
#define TOON_USES_POINT_SPOT (spot.w > 0.5)
#endif
#ifdef TOON_NO_POINT_DECAY
#define TOON_USES_POINT_DECAY false
#else
#define TOON_USES_POINT_DECAY (shape.x > 0.0)
#endif
#ifdef TOON_NO_POINT_RANGE
#define TOON_USES_POINT_RANGE false
#else
#define TOON_USES_POINT_RANGE (lightRange > 0.0)
#endif
#ifdef TOON_NO_SPECULAR
#define TOON_USES_SPECULAR false
#else
#define TOON_USES_SPECULAR (specularLight.x > 0.0)
#endif
#ifdef TOON_NO_SOFT_SHADOW
#define TOON_USES_SOFT_SHADOW false
#else
#define TOON_USES_SOFT_SHADOW (shadowFilterSettings.x > 0.5)
#endif
`;

// 몸 조각 셰이더의 기능 갈래. (갈래가 켜져 있으면 그 갈래를 쓰는 그리기, 꺼져 있으면 TOON_NO_* 를 정의해 글을 뺀다)
//   렌더러가 그리기의 텍스처, 빛 묶음, 그림자 입력을 보고 스스로 비트를 정한다. (유니티 셰이더 키워드 변형과 같은 꼴, 게임이 이름을 적지 않는다)
// - TOON_FEATURE_DEFINE_LIST 는 지운 갈래의 #define 을 소스에 넣는 차례다. (차례가 소스 글이라 새 이름은 뒤에 붙인다)
// - 비트는 두 낱말에 둔다. 그리기 낱말(그리기 꼴이 켜는 것, TOON_DRAW_FEATURE_LIST)과 빛 낱말(빛 묶음이 켜는 것, TOON_LIGHT_FEATURE_LIST, 자리 i 가 비트 i).
//   갈래가 32 를 넘어 자바스크립트 비트 연산(32 비트 정수) 하나에 담기지 않아서다. 프로그램 열쇠도 두 낱말을 쓴다. (러스트는 같은 이름과 차례)
//   그리기 낱말은 프로그램 칸 비트 둘(LOD 교차 페이드 비트 14, 모프 비트 30)을 같이 든다. 그리기 갈래는 그 둘을 건너뛰고 차례로 비트를 받는다. (툰 셰이더의 reservedMaterialKeywordMask)
//   그래서 지금 갈래 14 개는 비트 0 ~ 13 그대로이고, 새 갈래는 TOON_DRAW_FEATURE_LIST 끝에 붙이면 비트 15 부터 받는다. 그리기 낱말은 갈래 29 개, 빛 낱말은 22 개까지 든다. (넘으면 셰이더를 지을 때 던진다)
// - alphaTest 는 버리기 문(discard)이다. alphaCutoff 를 준 그리기만 켜고, 나머지 몸은 버리기 문이 없는 프로그램을 쓴다. (유니티 URP 의 _ALPHATEST_ON 셰이더 변형)
// - pointLights 는 점광 고리 자체다. 빛 묶음이 셰이더에 넘기는 점광이 하나라도 있을 때만 켠다. (유니티 URP 의 _ADDITIONAL_LIGHTS 키워드)
// - specular 는 빛 묶음의 하이라이트(반사광)다. 세기가 0 이면 끈다. (유니티 URP 의 _SPECULARHIGHLIGHTS_OFF 키워드, 머리카락 하이라이트는 따로)
// - softShadow 는 해 그림자의 3x3 PCF 다. 품질 항목 shadowFilter 가 hard 면 끄고 비교 읽기 한 번(하드웨어 쌍선형 비교)만 남긴다. (유니티 URP 의 _SHADOWS_SOFT 키워드)
//   켠 몸(기본 몸 포함)은 프레임 블록의 shadowFilterSettings.x 로 다시 갈라, 변형을 짓는 동안 기본 몸으로 그려도 같은 화면이다.
// - shadowCompare 는 해 그림자를 비교 샘플러(sampler2DShadow)로 읽는 갈래다. PCSS(pcss16, pcss32)면 끄고, 같은 유닛을 비교를 끈 샘플러 객체와 highp sampler2D 로 읽어 손으로 견준다.
//   (0.4.1 설계 C D1 의 날 깊이 읽기, 샘플러 수가 늘지 않는다) 기본 몸은 비교 갈래라, PCSS 변형을 짓는 동안은 3x3 PCF 로 그린다.
// - 그림자 두 비트는 해 그림자를 받지 않는 그리기(그림자 갈래가 꺼진 것)와 받을 그림자가 없을 때 모두 켠다. (글을 바꾸지 않으니 열쇠를 하나로 모은다, readShadowFeatureMask)
// - 더하는 갈래(TOON_ADDED_FEATURE_LIST)는 거꾸로 켤 때만 글이 들어간다. 모든 갈래를 켠 기본 몸에는 없고 TOON_NO_ 정의도 내지 않으니(TOON_FEATURE_DEFINE_LIST 밖), 끈 그리기의 프로그램은 갈래를 더하기 전과 바이트까지 같다.
//   켠 그리기만 그 글을 넣은 몸 변형으로 그린다. (유니티 shader_feature 의 켤 때 컴파일되는 키워드와 같은 꼴, insertAddedFeatures)
//   shadeGrade 는 그늘 경계 옮김 텍스처(마스크 텍스처의 A, shadeGradeStrength), maximumBrightness 는 확산 몫의 밝기 천장이다.
//   vertexShade 는 꼭짓점 무늬 칸의 채널로 그늘 문턱과 해 확산 세기를 바꾸는 것(vertexShadeOffsetChannel, vertexDiffuseChannel), sunOverride 는 해 방향 덮기(sunDirectionOverride)다.
//   rampRowControl 은 컨트롤 텍스처 G 로 램프 줄 고르기(rampRowFromControl)다. 빛 낱말의 rampRows 가 켜진 몸에만 글이 들어간다.
//   빛 낱말에도 더하는 갈래가 있다. rampRows 는 여러 줄 램프 텍스처(setRampTexture 의 rowCount 가 2 이상이거나 반사 줄), specularRamp 는 반사 램프(setSpecularRamp 의 칸이나 램프 텍스처의 반사 줄)다.
//   rampRows 는 램프 텍스처 갈래(rampTexture)가 켜진 몸에만 글이 들어간다. (readActiveAddedFeatures)
//   rimShade 는 림 그늘(setRimShade, 가장자리를 그늘처럼 어둡게), backlight 는 역광(setBacklight, 해가 뒤에 있을 때 가장자리에 드는 빛)이다. (빛 낱말)
//   lightProbeDiffuse 는 바탕빛을 물체 자리의 라이트 프로브로 받는 것이다. (ToonLightResponse.setLightProbeDiffuse, 장면 빛에 값이 든 라이트 프로브가 있을 때만, 빛 낱말, 샘플러를 쓰지 않는다, environmentDiffuse 와 같이 켜지 않는다)
//   lightmapDiffuse 는 바탕빛을 두 번째 UV 의 라이트맵으로 받는 것이다. (ToonLightResponse.setLightmapDiffuse, 그리기 꼴의 lightmapIndex 가 장면 빛의 라이트맵을 가리킬 때만, 빛 낱말, 샘플러 하나, 다른 바탕빛 갈래와 같이 켜지 않는다)
//   lightmapDirection 은 방향 라이트맵이다. (lightmapDiffuse 와 같이 켤 때만, 샘플러 하나 더)
//   environmentDiffuse 는 바탕빛을 하늘과 땅 반구 대신 장면 빛의 환경맵(구면 조화 함수)으로 받는 것이다. (ToonLightResponse.setEnvironmentDiffuse, 장면 빛에 환경맵이 있을 때만, 빛 낱말, 샘플러를 쓰지 않는다)
//   ambientOcclusionColor 는 모서리 어둠의 색(setAmbientOcclusionColor 의 색이나 다중 반사)이다. 모서리 어둠을 받는 몸에만 글이 들어간다. (빛 낱말, 렌더러에 건 값이 정하고 빛 묶음과 상관없다)
//   matcapTransform 은 매트캡 흐림, UV 배와 돌림, 기울임 고정, 마스크 반전(matcapBlur, matcapUvScale, matcapUvRotation, isMatcapRollStabilized, isMatcapMaskInverted),
//   matcapNormalTexture 는 매트캡 전용 노멀 맵(matcapNormalTexture)이다. 두 갈래는 매트캡 갈래(matcap)가 켜진 몸에만 글이 들어간다. (그리기 낱말)
//   hatching 은 해칭 무늬(hatchingTexture), parallax 는 시차(parallaxScale), emissionAnimation 은 빛남 애니메이션(emissionScroll, emissionRotationSpeed, emissionColorShiftSpeed, emissionViewShiftAmount)이다. (그리기 낱말, 기대는 갈래 없음)
//   dissolve 는 디졸브(dissolveMode 와 0 보다 큰 dissolveAmount)다. 바깥선 껍데기, 그림자 깊이, 선의 판도 같은 갈래를 켠다. (그리기 낱말, toondissolve.js)
//   characterShadow 는 캐릭터 칸이 있는 그림자 판(ShadowMap.setCharacterShadowEnabled)을 받는 것이다. 칸마다의 자리로 옮겨 읽어야 하니 그런 판을 받는 몸은 모두 켜고, 캐릭터 칸까지 받을지(receivesCharacterShadow)는 유니폼이다.
//   shadowExtinction 은 그림자 꿰뚫음(0 보다 큰 shadowExtinction)이다. 비교를 끈 샘플러로 날 깊이를 읽는다. (둘 다 그리기 낱말, shadow 갈래에 기대고 받을 그림자가 없으면 끈다, readFeatureMask, shadowregion.js)
//   surfaceCoverage 는 뒷면을 그리는 것(back 이 아닌 cullMode)과 바탕 텍스처의 알파를 읽지 않는 것(isAlphaIgnored)이다. (그리기 낱말)
//   uvMotion 은 텍스처 좌표의 돌림과 움직임 마스크(uvMotion 을 준 그리기)다. 바깥선 껍데기, 알파 시험 그림자 깊이, 알파 시험 선의 판도 같은 갈래를 켠다. (그리기 낱말, toonuvmotion.js)
//   rimLift 는 림 들기(0 이 아닌 setRimLift)다. 림 갈래(rim)가 켜진 몸에만 글이 들어간다. (빛 낱말)
const TOON_FEATURE_DEFINE_LIST = ["baseTexture", "emissiveTexture", "decalTexture", "matcap", "angelRing", "rampTexture", "shadeStops", "rim", "shadeRim", "shadow", "intensityLimit", "normalMap", "boxProjection", "maskTexture", "shadeColorTexture", "faceShadowTexture", "hairHighlight", "hairShiftTexture", "pointSpot", "pointDecay", "pointRange", "alphaTest", "pointLights", "specular", "softShadow", "shadowCompare"];
const TOON_FEATURE_DEFINE_TABLE = { baseTexture: "TOON_NO_BASE_TEXTURE", emissiveTexture: "TOON_NO_EMISSIVE_TEXTURE", decalTexture: "TOON_NO_DECAL_TEXTURE", matcap: "TOON_NO_MATCAP", angelRing: "TOON_NO_ANGEL_RING", rampTexture: "TOON_NO_RAMP_TEXTURE", shadeStops: "TOON_NO_SHADE_STOPS", rim: "TOON_NO_RIM", shadeRim: "TOON_NO_SHADE_RIM", shadow: "TOON_NO_SHADOW", intensityLimit: "TOON_NO_INTENSITY_LIMIT", normalMap: "TOON_NO_NORMAL_MAP", boxProjection: "TOON_NO_BOX_PROJECTION", maskTexture: "TOON_NO_MASK_TEXTURE", shadeColorTexture: "TOON_NO_SHADE_COLOR_TEXTURE", faceShadowTexture: "TOON_NO_FACE_SHADOW_TEXTURE", hairHighlight: "TOON_NO_HAIR_HIGHLIGHT", hairShiftTexture: "TOON_NO_HAIR_SHIFT_TEXTURE", pointSpot: "TOON_NO_POINT_SPOT", pointDecay: "TOON_NO_POINT_DECAY", pointRange: "TOON_NO_POINT_RANGE", alphaTest: "TOON_NO_ALPHA_TEST", pointLights: "TOON_NO_POINT_LIGHTS", specular: "TOON_NO_SPECULAR", softShadow: "TOON_NO_SOFT_SHADOW", shadowCompare: "TOON_NO_SHADOW_COMPARE" };
const TOON_DRAW_FEATURE_LIST = ["baseTexture", "emissiveTexture", "decalTexture", "matcap", "angelRing", "shadow", "normalMap", "boxProjection", "maskTexture", "shadeColorTexture", "faceShadowTexture", "hairHighlight", "hairShiftTexture", "alphaTest", "shadeGrade", "maximumBrightness", "vertexShade", "sunOverride", "rampRowControl", "matcapTransform", "matcapNormalTexture", "hatching", "parallax", "emissionAnimation", "dissolve", "characterShadow", "shadowExtinction", "surfaceCoverage", "uvMotion"];
const TOON_ADDED_FEATURE_LIST = ["shadeGrade", "maximumBrightness", "vertexShade", "sunOverride", "rampRowControl", "matcapTransform", "matcapNormalTexture", "hatching", "parallax", "emissionAnimation", "dissolve", "characterShadow", "shadowExtinction", "surfaceCoverage", "uvMotion", "rampRows", "specularRamp", "rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse", "lightmapDiffuse", "lightmapDirection", "ambientOcclusionColor", "rimLift"]; // 더하는 갈래. (켤 때만 몸 글에 들어간다, 그리기 갈래는 TOON_DRAW_FEATURE_LIST 의 끝, 빛 갈래는 TOON_LIGHT_FEATURE_LIST 의 끝)
const TOON_LIGHT_FEATURE_LIST = ["rampTexture", "shadeStops", "rim", "shadeRim", "intensityLimit", "pointSpot", "pointDecay", "pointRange", "pointLights", "specular", "softShadow", "shadowCompare", "rampRows", "specularRamp", "rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse", "lightmapDiffuse", "lightmapDirection", "ambientOcclusionColor", "rimLift"];
const TOON_DRAW_FEATURE_BASE_TEXTURE = 1;
const TOON_DRAW_FEATURE_EMISSIVE_TEXTURE = 2;
const TOON_DRAW_FEATURE_DECAL_TEXTURE = 4;
const TOON_DRAW_FEATURE_MATCAP = 8;
const TOON_DRAW_FEATURE_ANGEL_RING = 16;
const TOON_DRAW_FEATURE_SHADOW = 32;
const TOON_DRAW_FEATURE_NORMAL_MAP = 64;
const TOON_DRAW_FEATURE_BOX_PROJECTION = 128;
const TOON_DRAW_FEATURE_MASK_TEXTURE = 256;
const TOON_DRAW_FEATURE_SHADE_COLOR_TEXTURE = 512;
const TOON_DRAW_FEATURE_FACE_SHADOW_TEXTURE = 1024;
const TOON_DRAW_FEATURE_HAIR_HIGHLIGHT = 2048;
const TOON_DRAW_FEATURE_HAIR_SHIFT_TEXTURE = 4096;
const TOON_DRAW_FEATURE_ALPHA_TEST = 8192;
const TOON_DRAW_FEATURE_SHADE_GRADE = 32768; // 비트 15. (비트 14 는 LOD 교차 페이드 칸 비트라 건너뛴다)
const TOON_DRAW_FEATURE_MAXIMUM_BRIGHTNESS = 65536; // 비트 16.
const TOON_DRAW_FEATURE_VERTEX_SHADE = 131072; // 비트 17.
const TOON_DRAW_FEATURE_SUN_OVERRIDE = 262144; // 비트 18.
const TOON_DRAW_FEATURE_RAMP_ROW_CONTROL = 524288; // 비트 19.
const TOON_DRAW_FEATURE_MATCAP_TRANSFORM = 1048576; // 비트 20.
const TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE = 2097152; // 비트 21.
const TOON_DRAW_FEATURE_HATCHING = 4194304; // 비트 22.
const TOON_DRAW_FEATURE_PARALLAX = 8388608; // 비트 23.
const TOON_DRAW_FEATURE_EMISSION_ANIMATION = 16777216; // 비트 24.
const TOON_DRAW_FEATURE_DISSOLVE = 33554432; // 비트 25. (몸만이 아니라 바깥선 껍데기, 그림자 깊이, 선의 판도 같은 갈래를 넣는다)
const TOON_DRAW_FEATURE_CHARACTER_SHADOW = 67108864; // 비트 26. (그리기 꼴이 아니라 받는 그림자 판이 정한다, readFeatureMask)
const TOON_DRAW_FEATURE_SHADOW_EXTINCTION = 134217728; // 비트 27.
const TOON_DRAW_FEATURE_SURFACE_COVERAGE = 268435456; // 비트 28.
const TOON_DRAW_FEATURE_UV_MOTION = 536870912; // 비트 29. (몸만이 아니라 바깥선 껍데기, 알파 시험 그림자 깊이, 알파 시험 선의 판도 같은 갈래를 넣는다)
const TOON_DRAW_FEATURE_ADDED = TOON_DRAW_FEATURE_SHADE_GRADE | TOON_DRAW_FEATURE_MAXIMUM_BRIGHTNESS | TOON_DRAW_FEATURE_VERTEX_SHADE | TOON_DRAW_FEATURE_SUN_OVERRIDE | TOON_DRAW_FEATURE_RAMP_ROW_CONTROL | TOON_DRAW_FEATURE_MATCAP_TRANSFORM | TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE | TOON_DRAW_FEATURE_HATCHING | TOON_DRAW_FEATURE_PARALLAX | TOON_DRAW_FEATURE_EMISSION_ANIMATION | TOON_DRAW_FEATURE_DISSOLVE | TOON_DRAW_FEATURE_CHARACTER_SHADOW | TOON_DRAW_FEATURE_SHADOW_EXTINCTION | TOON_DRAW_FEATURE_SURFACE_COVERAGE | TOON_DRAW_FEATURE_UV_MOTION; // 더하는 갈래 비트. (기본 몸에 없는 갈래)
// 모프 타깃 비트. (그리기 낱말, 몸 조각 셰이더의 갈래가 아니라 세 정점 셰이더에 TOON_MORPH_GLSL 을 넣은 프로그램 칸을 고른다, 모형에 모프 타깃이 있고 쓰는 가중치가 있는 그리기만 켠다)
// - 나머지 비트는 그 칸 안의 몸 기능 갈래를 고른다. 꺼진 그리기는 모프를 넣기 전과 같은 프로그램을 쓴다.
// - 그리기 갈래 비트와 겹치지 않게 높은 자리에 둔다. (갈래가 늘어도 그대로, 32 비트 부호 칸은 쓰지 않는다)
const TOON_DRAW_FEATURE_MORPH = 1073741824;
// LOD 교차 페이드 디더 비트. (그리기 낱말, 몸 조각 셰이더의 갈래가 아니라 몸, 바깥선 껍데기, 그림자 깊이 조각 셰이더 넷에 TOON_LOD_FADE_GLSL 을 넣은 프로그램 칸을 고른다, 꼴의 lodFade 가 1 보다 작은 그리기만 켠다)
// - 모든 갈래 비트(TOON_DRAW_FEATURE_ALL) 밖에 둔다. 꺼진 그리기는 디더를 넣기 전과 바이트까지 같은 프로그램을 쓴다. (유니티 LOD_FADE_CROSSFADE 셰이더 변형)
const TOON_DRAW_FEATURE_LOD_FADE = 16384;
// 바깥선 갈래. (켠 것만 바깥선 껍데기의 정점, 조각 셰이더에 넣는다, 끈 그리기는 글이 그대로인 기본 바깥선 프로그램, 비트는 바깥선 낱말)
// - 바깥선 프로그램은 재질 낱말 자리에 이 낱말을 받는다. (몸의 그리기 낱말과 따로, composeToonShaderSources)
const TOON_OUTLINE_FEATURE_LIST = ["outlineWidthTexture", "outlineColorTexture", "outlineBaseColor", "dissolve", "outlineVertexDepth", "uvMotion"];
const TOON_OUTLINE_FEATURE_WIDTH_TEXTURE = 1; // 굵기 텍스처. (정점 셰이더가 R 을 굵기 배에 곱한다)
const TOON_OUTLINE_FEATURE_COLOR_TEXTURE = 2; // 색 텍스처. (조각 셰이더가 rgb 를 선 색에 곱한다)
const TOON_OUTLINE_FEATURE_BASE_COLOR = 4; // 바탕색 섞기. (몸의 바탕색을 선 색에 곱하거나 섞는다)
const TOON_OUTLINE_FEATURE_DISSOLVE = 8; // 디졸브. (몸이 녹은 자리의 선을 버리거나 비치게, 몸의 디졸브 갈래와 같이 켠다)
const TOON_OUTLINE_FEATURE_VERTEX_DEPTH = 16; // 꼭짓점 깊이 밀기. (껍데기 점마다의 깊이 밀기 x outlineVertexDepthScale 을 outlineOffsetZ 에 더한다)
const TOON_OUTLINE_FEATURE_UV_MOTION = 32; // 텍스처 좌표의 움직임. (굵기, 색, 바탕 텍스처를 읽는 바깥선만 켠다)
const TOON_OUTLINE_FEATURE_BIT_TABLE = System.Object.freeze({ outlineWidthTexture: TOON_OUTLINE_FEATURE_WIDTH_TEXTURE, outlineColorTexture: TOON_OUTLINE_FEATURE_COLOR_TEXTURE, outlineBaseColor: TOON_OUTLINE_FEATURE_BASE_COLOR, dissolve: TOON_OUTLINE_FEATURE_DISSOLVE, outlineVertexDepth: TOON_OUTLINE_FEATURE_VERTEX_DEPTH, uvMotion: TOON_OUTLINE_FEATURE_UV_MOTION }); // 이름 → 바깥선 낱말 비트.
// 그림자 깊이 갈래. (켠 것만 그림자 깊이와 알파 시험 그림자 깊이의 정점, 조각 셰이더에 넣는다, 끈 그리기는 글이 그대로인 기본 깊이 프로그램)
// - 그림자 깊이와 선의 판(depthNormals) 패스는 그리기 낱말의 그 비트만 읽는다. (composeToonShaderSources)
const TOON_DEPTH_FEATURE_LIST = ["dissolve", "uvMotion"]; // uvMotion 은 알파 시험 그림자 깊이에만 글이 들어간다.
const DEPTH_VARIANT_ALPHA_TEST = 1; // 그림자 깊이 칸 번호의 알파 시험 비트. (readDepthVariantEntry)
export const DEPTH_VARIANT_DISSOLVE = 2; // 그림자 깊이 칸 번호의 디졸브 비트.
const DEPTH_VARIANT_UV_MOTION = 4; // 그림자 깊이 칸 번호의 텍스처 좌표 움직임 비트. (알파 시험과 같이 켠다)
const TOON_LIGHT_FEATURE_RAMP_TEXTURE = 1;
const TOON_LIGHT_FEATURE_SHADE_STOPS = 2;
const TOON_LIGHT_FEATURE_RIM = 4;
const TOON_LIGHT_FEATURE_SHADE_RIM = 8;
const TOON_LIGHT_FEATURE_INTENSITY_LIMIT = 16;
const TOON_LIGHT_FEATURE_POINT_SPOT = 32;
const TOON_LIGHT_FEATURE_POINT_DECAY = 64;
const TOON_LIGHT_FEATURE_POINT_RANGE = 128;
const TOON_LIGHT_FEATURE_POINT_LIGHTS = 256;
const TOON_LIGHT_FEATURE_SPECULAR = 512;
const TOON_LIGHT_FEATURE_SOFT_SHADOW = 1024;
const TOON_LIGHT_FEATURE_SHADOW_COMPARE = 2048;
const TOON_LIGHT_FEATURE_RAMP_ROWS = 4096;
const TOON_LIGHT_FEATURE_SPECULAR_RAMP = 8192;
const TOON_LIGHT_FEATURE_RIM_SHADE = 16384;
const TOON_LIGHT_FEATURE_BACKLIGHT = 32768;
const TOON_LIGHT_FEATURE_ENVIRONMENT_DIFFUSE = 65536;
const TOON_LIGHT_FEATURE_LIGHT_PROBE_DIFFUSE = 131072;
const TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE = 262144;
const TOON_LIGHT_FEATURE_LIGHTMAP_DIRECTION = 524288;
const TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR = 1048576; // 비트 20. (빛 묶음이 아니라 렌더러에 건 모서리 어둠의 색이 정한다, readLightFeatureMask)
const TOON_LIGHT_FEATURE_RIM_LIFT = 2097152; // 비트 21.
const TOON_LIGHT_FEATURE_ADDED = TOON_LIGHT_FEATURE_RAMP_ROWS | TOON_LIGHT_FEATURE_SPECULAR_RAMP | TOON_LIGHT_FEATURE_RIM_SHADE | TOON_LIGHT_FEATURE_BACKLIGHT | TOON_LIGHT_FEATURE_ENVIRONMENT_DIFFUSE | TOON_LIGHT_FEATURE_LIGHT_PROBE_DIFFUSE | TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE | TOON_LIGHT_FEATURE_LIGHTMAP_DIRECTION | TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR | TOON_LIGHT_FEATURE_RIM_LIFT; // 빛 낱말의 더하는 갈래 비트. (기본 몸에 없는 갈래)
const TOON_LIGHT_FEATURE_POINT_BITS = TOON_LIGHT_FEATURE_POINT_SPOT | TOON_LIGHT_FEATURE_POINT_DECAY | TOON_LIGHT_FEATURE_POINT_RANGE;
const TOON_LIGHT_FEATURE_SHADOW_BITS = TOON_LIGHT_FEATURE_SOFT_SHADOW | TOON_LIGHT_FEATURE_SHADOW_COMPARE; // 해 그림자 거르기 두 비트. (pcf3x3 이 둘 다 켠 것)
const DEFAULT_SHADOW_FILTER_SETTINGS = readShadowFilterSettings(null, 1, ShadowFilter.pcf3x3); // 받을 그림자가 없을 때의 거르기 값. (3x3 PCF)
const TOON_LIGHT_FEATURE_KEY_SCALE = SHADER_VARIANT_KEY_SCALE; // 몸 변형 칸의 수 열쇠 = 그리기 낱말 x 이 값 + 빛 낱말. (Shader.readVariantKey, 빛 낱말은 22 비트 안, 그리기 낱말 31 비트와 곱해도 2^53 안이라 정수로 정확하다)
// 품질 항목 toonFeatureMask 가 덜지 않는 갈래. (alphaTest 와 dissolve 는 버리기 문이라 빼면 구멍이 메워져 화면 뜻이 바뀌고, 해 그림자 거르기 두 비트는 품질 항목 shadowFilter 와 묶은 그림자 샘플러가 정한다)
// - characterShadow 는 받는 그림자 판이 정한다. (빼면 칸을 나눈 판을 한 칸으로 읽는다, 캐릭터 칸은 품질 항목 characterShadowResolution 0 으로 끈다)
// - uvMotion 은 텍스처를 읽는 자리다. (빼면 다른 그림이 된다)
const TOON_QUALITY_KEPT_DRAW_FEATURES = TOON_DRAW_FEATURE_ALPHA_TEST | TOON_DRAW_FEATURE_DISSOLVE | TOON_DRAW_FEATURE_CHARACTER_SHADOW | TOON_DRAW_FEATURE_UV_MOTION;
const TOON_QUALITY_KEPT_LIGHT_FEATURES = TOON_LIGHT_FEATURE_SHADOW_BITS;
//==============================================================================
// 빛 반응의 램프 쪽 더하는 갈래 비트. (rampRows, specularRamp)
// - rampRows 는 램프 텍스처가 있고 확산 줄이 둘 이상이거나 반사 줄이 있을 때다. (한 줄 텍스처는 지금 몸 그대로)
// - specularRamp 는 하이라이트 세기가 0 보다 크고, 반사 램프 칸이 둘 이상이거나 램프 텍스처에 반사 줄이 있을 때다.
//==============================================================================
/**
 * @param { ToonLightResponse } lightResponse - 빛 반응.
 * @param { boolean } hasRampTexture - 램프 텍스처가 있는지.
 * @param { boolean } isSpecular - 하이라이트 세기가 0 보다 큰지.
 * @returns { number } 빛 낱말 비트.
 */
function readRampFeatureMask(lightResponse, hasRampTexture, isSpecular) {
	const rampTextureOptions = lightResponse.getRampTextureOptions();
	const hasSpecularRows = hasRampTexture && rampTextureOptions.hasSpecularRows;
	const isRampRows = hasRampTexture && (rampTextureOptions.rowCount >= 2 || hasSpecularRows);
	const isSpecularRamp = isSpecular && (lightResponse.getSpecularRamp().positions.length >= 2 || hasSpecularRows);
	return (isRampRows ? TOON_LIGHT_FEATURE_RAMP_ROWS : 0) | (isSpecularRamp ? TOON_LIGHT_FEATURE_SPECULAR_RAMP : 0);
}

//==============================================================================
// 모서리 어둠의 색 다듬기. (채널마다 0 ~ 1)
//==============================================================================
/**
 * @param { Array<number> } color - [r, g, b] 선형 색.
 * @returns { Array<number> } 다듬은 색. (새 배열)
 */
export function readAmbientOcclusionColorValue(color) {
	return [0, 1, 2].map((channel) => System.Math.max(0, System.Math.min(1, color[channel])));
}

//==============================================================================
// 모서리 어둠의 색 갈래를 켤 값인지. (검정에 다중 반사 끔이면 지금 몸 그대로)
//==============================================================================
/**
 * @param { Array<number> } color - 모서리 어둠의 색.
 * @param { boolean } isMultiBounce - 다중 반사인지.
 * @returns { boolean } 켤 값이면 true.
 */
export function isAmbientOcclusionColorUsed(color, isMultiBounce) {
	return isMultiBounce || color[0] > 0 || color[1] > 0 || color[2] > 0;
}

//==============================================================================
// 빛 반응의 가장자리 쪽 더하는 갈래 비트. (rimShade, backlight, rimLift)
// - rimShade 는 림 그늘 세기가 0 보다 클 때, backlight 는 역광 색의 어느 채널이 0 보다 클 때, rimLift 는 림 빛이 있고 림 들기가 0 이 아닐 때다.
//==============================================================================
/**
 * @param { ToonLightResponse } lightResponse - 빛 반응.
 * @returns { number } 빛 낱말 비트.
 */
function readEdgeLightFeatureMask(lightResponse) {
	const rimShade = lightResponse.getRimShade();
	const backlight = lightResponse.getBacklight();
	const isBacklight = backlight.color[0] > 0 || backlight.color[1] > 0 || backlight.color[2] > 0;
	return (rimShade.strength > 0 ? TOON_LIGHT_FEATURE_RIM_SHADE : 0) | (isBacklight ? TOON_LIGHT_FEATURE_BACKLIGHT : 0) | (lightResponse.getRimLight().power > 0 && lightResponse.getRimLift() !== 0 ? TOON_LIGHT_FEATURE_RIM_LIFT : 0);
}
//==============================================================================
// 바탕빛을 라이트맵이나 라이트 프로브나 환경맵으로 받는 갈래 비트. (lightmapDiffuse 와 lightmapDirection, lightProbeDiffuse, environmentDiffuse)
// - 라이트맵을 골랐고 이 그리기가 받을 라이트맵이 있으면 그것이 가장 앞선다.
// - 라이트 프로브를 골랐고 장면 빛에 값이 든 무리가 있으면 그것이 앞선다.
// - 빛 반응이 골랐고 장면 빛에 셈한 환경맵이 있으며 바탕빛 길이 구면 조화 함수일 때다. 환경맵의 준비는 빛 묶음의 판 번호에 들지 않아 그리기마다 본다.
//==============================================================================
/**
 * @param { ToonLightSet } lightSet - 빛 묶음.
 * @param { Lightmap | null } [lightmap] - 이 그리기가 받을 라이트맵. (없으면 null)
 * @returns { number } 빛 낱말 비트.
 */
function readEnvironmentFeatureMask(lightSet, lightmap = null) {
	if (lightmap !== null && lightSet.getLightResponse().isLightmapDiffuse()) {
		return TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE | (lightSet.getLightEnvironment().isLightmapDirectional() && lightmap.getDirectionTexture() !== null ? TOON_LIGHT_FEATURE_LIGHTMAP_DIRECTION : 0);
	}
	if (lightSet.getLightResponse().isLightProbeDiffuse() && lightSet.getLightEnvironment().readActiveLightProbes() !== null) {
		return TOON_LIGHT_FEATURE_LIGHT_PROBE_DIFFUSE;
	}
	if (!lightSet.getLightResponse().isEnvironmentDiffuse()) {
		return 0;
	}
	return lightSet.getLightEnvironment().readActiveIndirectMode() === IndirectMode.sphericalHarmonics ? TOON_LIGHT_FEATURE_ENVIRONMENT_DIFFUSE : 0;
}
// 장면 빛의 점광이 쓰는 갈래 비트. (셰이더에 넘기는 점광이 있으면 점광 고리 비트를 켜고, 그 수 안에서 스포트라이트, 거리 감쇠, 반지름 가운데 쓰는 빛이 하나라도 있으면 그 비트를 켠다)
// - 점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많은 장면은 세 비트를 모두 켠다. (물체마다 고르는 빛이 다르다)
// - 점광이 하나도 없으면 점광 고리 비트를 끄고 세 비트는 모두 켠다. (고리를 통째로 빼니 세 비트는 글을 바꾸지 않는다, 열쇠를 하나로 모은다)
function readPointFeatureMask(lightEnvironment) {
	const pointLights = lightEnvironment.getPointLights();
	const pointLightCount = lightEnvironment.getPointLightCount();
	if (pointLightCount <= 0) {
		return TOON_LIGHT_FEATURE_POINT_BITS;
	}
	if (lightEnvironment.isPointLightListed()) {
		return TOON_LIGHT_FEATURE_POINT_LIGHTS | TOON_LIGHT_FEATURE_POINT_BITS; // 물체마다 고르는 빛이 달라 세 갈래를 모두 켠다. (셰이더가 빛마다의 값으로 다시 가른다)
	}
	let mask = TOON_LIGHT_FEATURE_POINT_LIGHTS;
	for (let lightIndex = 0; lightIndex < pointLightCount; ++lightIndex) {
		const pointLight = pointLights[lightIndex];
		if (pointLight.direction !== null) {
			mask |= TOON_LIGHT_FEATURE_POINT_SPOT;
		}
		if (pointLight.decay > 0) {
			mask |= TOON_LIGHT_FEATURE_POINT_DECAY;
		}
		if (pointLight.range > 0) {
			mask |= TOON_LIGHT_FEATURE_POINT_RANGE;
		}
	}
	return mask;
}

//==============================================================================
// 점광 세 갈래(스포트라이트, 거리 감쇠, 반지름)를 모두 켠 빛 낱말. (점광 고리를 켠 낱말만 넓히고, 끈 낱말은 그대로)
// - 넓힌 변형은 좁힌 변형과 같은 화면이다. (세 갈래는 빛마다의 값으로 다시 가른다) 좁힌 변형이 아직 없을 때 대신 그린다. (readSolidVariant)
//==============================================================================
/**
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { number } 넓힌 빛 낱말.
 */
function readWidePointFeatureMask(lightFeatureMask) {
	if ((lightFeatureMask & TOON_LIGHT_FEATURE_POINT_LIGHTS) === 0) {
		return lightFeatureMask;
	}
	return lightFeatureMask | TOON_LIGHT_FEATURE_POINT_BITS;
}

//==============================================================================
// 점광을 고를 모형의 경계 구. (스킨 모형의 드로어블은 모형 전체의 것이라 한 캐릭터의 부분들이 같은 빛을 받는다)
//==============================================================================
/**
 * @param { object } mesh - 모형.
 * @returns { object } { boundingCenter, boundingRadius }.
 */
function readPointLightBounds(mesh) {
	return mesh.probeBounds !== null && mesh.probeBounds !== undefined ? mesh.probeBounds : mesh;
}

//==============================================================================
// 점광 번호 목록을 도는 몸 변형의 칸 열쇠. (보통 변형과 같은 칸 표에 음수로 넣는다)
//==============================================================================
/**
 * @param { number } featureMask - 그리기 낱말.
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { number } 음수 열쇠.
 */
function readListedVariantKey(featureMask, lightFeatureMask) {
	return -1 - (featureMask * TOON_LIGHT_FEATURE_KEY_SCALE + lightFeatureMask);
}

//==============================================================================
// 빛 낱말의 점광 갈래를 장면 빛 올리기에서 뺄 갈래로. (Renderer3D.uploadLightEnvironmentUniforms 의 LIGHT_UPLOAD_NO_POINT_*)
//==============================================================================
/**
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { number } LIGHT_UPLOAD_NO_POINT_* 의 합.
 */
function readRemovedPointParts(lightFeatureMask) {
	return ((lightFeatureMask & TOON_LIGHT_FEATURE_POINT_LIGHTS) !== 0 ? LIGHT_UPLOAD_NO_POINT_LIGHTS : 0) | ((lightFeatureMask & TOON_LIGHT_FEATURE_POINT_SPOT) !== 0 ? LIGHT_UPLOAD_NO_POINT_SPOT : 0) | ((lightFeatureMask & TOON_LIGHT_FEATURE_POINT_DECAY) !== 0 ? LIGHT_UPLOAD_NO_POINT_DECAY : 0) | ((lightFeatureMask & TOON_LIGHT_FEATURE_POINT_RANGE) !== 0 ? LIGHT_UPLOAD_NO_POINT_RANGE : 0);
}

//==============================================================================
// 점광 고리 비트를 뒤집은 빛 낱말. (미리 짓기가 점광이 나타나거나 사라질 때의 몸을 함께 짓는다, 점광 세 갈래는 모두 켠다)
// - 켜는 쪽은 넓힌 변형이라 점광이 나타난 첫 그리기가 그것으로 그린다. 끄는 쪽은 점광이 없는 빛 묶음의 낱말과 같다. (readPointFeatureMask)
//==============================================================================
/**
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { number } 점광 고리 비트를 뒤집은 빛 낱말.
 */
function readPointLightsTwinMask(lightFeatureMask) {
	return (lightFeatureMask ^ TOON_LIGHT_FEATURE_POINT_LIGHTS) | TOON_LIGHT_FEATURE_POINT_BITS;
}

//==============================================================================
// 해 그림자 거르기의 빛 낱말 비트 걸기. (softShadow, shadowCompare 두 비트를 거르기대로 바꾼다)
// - hard 는 softShadow 를 끄고, PCSS 는 shadowCompare 를 끄고, pcf3x3 과 모르는 값은 둘 다 켠다.
//==============================================================================
/**
 * @param { number } lightFeatureMask - 빛 낱말.
 * @param { string } shadowFilter - ShadowFilter.
 * @returns { number } 그림자 두 비트를 바꾼 빛 낱말.
 */
function applyShadowFilterFeatureBits(lightFeatureMask, shadowFilter) {
	const sharedMask = lightFeatureMask | TOON_LIGHT_FEATURE_SHADOW_BITS;
	switch (shadowFilter) {
		case ShadowFilter.hard: {
			return sharedMask & ~TOON_LIGHT_FEATURE_SOFT_SHADOW;
		}
		case ShadowFilter.pcss16:
		case ShadowFilter.pcss32: {
			return sharedMask & ~TOON_LIGHT_FEATURE_SHADOW_COMPARE;
		}
		default: {
			return sharedMask;
		}
	}
}

//==============================================================================
// 품질 항목 toonFeatureMask 를 덜 그리기 낱말과 빛 낱말로 풀기. (값 = 그리기 낱말 비트 x 4194304 + 빛 낱말 비트, 몸 변형 열쇠와 같은 꼴, Shader.readVariantKey)
// - 모르는 비트와 덜지 않는 갈래(alphaTest, dissolve, characterShadow, 해 그림자 거르기 두 비트)는 버린다.
// - 기대는 갈래도 같이 던다. 램프 텍스처(rampTexture)를 덜면 그 줄(rampRows)을, 램프 줄을 덜면 컨트롤 텍스처 G 줄 고르기(rampRowControl)를, 하이라이트(specular)를 덜면 반사 램프(specularRamp)를,
//   매트캡(matcap)을 덜면 매트캡 꼴(matcapTransform)과 매트캡 전용 노멀 맵(matcapNormalTexture)을 던다.
//==============================================================================
/**
 * @param { number } toonFeatureMask - 품질 항목 toonFeatureMask 의 값. (0 이면 덜지 않음)
 * @returns { { drawMask: number, lightMask: number } } 덜 그리기 낱말과 빛 낱말.
 */
function readQualityFeatureMasks(toonFeatureMask) {
	const value = typeof toonFeatureMask === "number" && System.Number.isFinite(toonFeatureMask) && toonFeatureMask > 0 ? System.Math.floor(toonFeatureMask) : 0;
	const masks = Shader.readVariantKeywordMasks(System.Math.min(value, System.Number.MAX_SAFE_INTEGER));
	let drawMask = (masks.materialKeywordMask & (TOON_DRAW_FEATURE_ALL | TOON_DRAW_FEATURE_ADDED)) & ~TOON_QUALITY_KEPT_DRAW_FEATURES;
	let lightMask = (masks.sceneKeywordMask & (TOON_LIGHT_FEATURE_ALL | TOON_LIGHT_FEATURE_ADDED)) & ~TOON_QUALITY_KEPT_LIGHT_FEATURES;
	if ((lightMask & TOON_LIGHT_FEATURE_RAMP_TEXTURE) !== 0) {
		lightMask |= TOON_LIGHT_FEATURE_RAMP_ROWS;
	}
	if ((lightMask & TOON_LIGHT_FEATURE_SPECULAR) !== 0) {
		lightMask |= TOON_LIGHT_FEATURE_SPECULAR_RAMP;
	}
	if ((lightMask & TOON_LIGHT_FEATURE_RIM) !== 0) {
		lightMask |= TOON_LIGHT_FEATURE_RIM_LIFT;
	}
	if ((lightMask & TOON_LIGHT_FEATURE_RAMP_ROWS) !== 0) {
		drawMask |= TOON_DRAW_FEATURE_RAMP_ROW_CONTROL;
	}
	if ((drawMask & TOON_DRAW_FEATURE_MATCAP) !== 0) {
		drawMask |= TOON_DRAW_FEATURE_MATCAP_TRANSFORM | TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE;
	}
	return { drawMask: drawMask, lightMask: lightMask };
}

//==============================================================================
// 두 낱말이 모든 갈래를 켰는지. (그렇면 갈래를 지우지 않은 기본 몸 프로그램을 쓴다, 모프 비트와 LOD 교차 페이드 비트는 보지 않는다)
// - 더하는 갈래(TOON_DRAW_FEATURE_ADDED, TOON_LIGHT_FEATURE_ADDED)를 켠 낱말은 기본 몸이 아니다. (기본 몸에 그 글이 없다)
//==============================================================================
/**
 * @param { number } featureMask - 그리기 낱말.
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { boolean } 모두 켰으면 참.
 */
function isFullFeatureMask(featureMask, lightFeatureMask) {
	return (featureMask & TOON_DRAW_FEATURE_ADDED) === 0 && (lightFeatureMask & TOON_LIGHT_FEATURE_ADDED) === 0 && TOON_SHADER.isFullKeywordMask(featureMask | TOON_DRAW_FEATURE_ADDED, lightFeatureMask | TOON_LIGHT_FEATURE_ADDED);
}

// 몸 조각 셰이더의 내장 샘플러. (keyword 갈래가 켜져 있으면 프로그램이 쓴다, requires 가 있으면 그 갈래(그리기 낱말이나 빛 낱말)도 켜져야 쓴다, 차례는 알림 글의 차례)
// - 셰이더가 샘플러를 읽는 자리의 갈래 조건과 같아야 한다. (유니폼 한도 시험이 갈래 조합마다 이 셈과 링크한 프로그램의 활성 샘플러 수를 견준다)
const TOON_BUILTIN_SAMPLER_LIST = [
	{ name: "rampTexture", keyword: "rampTexture", requires: null },
	{ name: "shadowTexture", keyword: "shadow", requires: null },
	{ name: "localShadowTexture", keyword: "shadow", requires: "pointLights" },
	{ name: "baseColorTexture", keyword: "baseTexture", requires: null },
	{ name: "emissiveTexture", keyword: "emissiveTexture", requires: null },
	{ name: "decalTexture", keyword: "decalTexture", requires: null },
	{ name: "matcapTexture", keyword: "matcap", requires: null },
	{ name: "angelRingTexture", keyword: "angelRing", requires: null },
	{ name: "normalMapTexture", keyword: "normalMap", requires: null },
	{ name: "surfaceMaskTexture", keyword: "maskTexture", requires: null },
	{ name: "shadeColorTexture", keyword: "shadeColorTexture", requires: null },
	{ name: "faceShadowTexture", keyword: "faceShadowTexture", requires: null },
	{ name: "controlTexture", keyword: "hairShiftTexture", requires: "hairHighlight" },
	{ name: "controlTexture", keyword: "rampRowControl", requires: "rampRows" }, // 컨트롤 텍스처 G 로 램프 줄 고르기. (머리카락 이동과 같은 유닛, 셰이더가 이름마다 한 번 센다)
	{ name: "matcapNormalTexture", keyword: "matcapNormalTexture", requires: "matcap" }, // 매트캡 전용 노멀 맵.
	{ name: "hatchingTexture", keyword: "hatching", requires: null }, // 해칭 무늬.
	{ name: LIGHTMAP_SAMPLER_NAME, keyword: "lightmapDiffuse", requires: null }, // 라이트맵.
	{ name: LIGHTMAP_DIRECTION_SAMPLER_NAME, keyword: "lightmapDirection", requires: "lightmapDiffuse" }, // 방향 라이트맵.
	{ name: "controlTexture", keyword: "parallax", requires: null }, // 컨트롤 텍스처 B 로 시차 높이. (머리카락 이동, 램프 줄 고르기와 같은 유닛, 셰이더가 이름마다 한 번 센다)
	{ name: "uvMotionMaskTexture", keyword: "uvMotion", requires: null }, // 텍스처 좌표 움직임의 마스크.
	{ name: "controlTexture", keyword: "dissolve", requires: null }, // 컨트롤 텍스처 A 로 디졸브 마스크. (같은 유닛, 모드는 유니폼이라 마스크가 아니어도 선언된다)
];

// 툰 셰이더. (ShaderLibrary 의 "vanilla/toon", 재질 키워드는 그리기 낱말, 장면 키워드는 빛 낱말, 패스는 몸, 바깥선 껍데기, 그림자 깊이, 가짜 그림자, 깊이와 노멀)
// - 꺼진 키워드는 TOON_FEATURE_DEFINE_LIST 차례로 TOON_NO_ 정의가 된다. (composeToonProgramSources 의 disabledFeatures)
// - shadowCaster 패스의 알파 시험(isAlphaTested)은 alphaCutoff 를 준 그리기의 그림자 깊이다. (유니티 URP ShadowCaster 의 _ALPHATEST_ON)
const TOON_SHADER = new Shader({
	name: "vanilla/toon",
	passList: [ShaderPass.forward, ShaderPass.outline, ShaderPass.shadowCaster, ShaderPass.fakeShadow, ShaderPass.hairShadow, ShaderPass.depthNormals],
	materialKeywordList: TOON_DRAW_FEATURE_LIST,
	sceneKeywordList: TOON_LIGHT_FEATURE_LIST,
	reservedMaterialKeywordMask: TOON_DRAW_FEATURE_LOD_FADE | TOON_DRAW_FEATURE_MORPH,
	keywordOrder: TOON_FEATURE_DEFINE_LIST,
	samplerList: TOON_BUILTIN_SAMPLER_LIST,
	composeSources: composeToonShaderSources,
});
ShaderLibrary.register(TOON_SHADER);
const TOON_DRAW_FEATURE_ALL = TOON_SHADER.getFullMaterialKeywordMask() & ~TOON_DRAW_FEATURE_ADDED; // 기본 몸이 지닌 모든 그리기 갈래 비트. (프로그램 칸 비트와 더하는 갈래는 빼고, 지금 16383)
const TOON_LIGHT_FEATURE_ALL = TOON_SHADER.getFullSceneKeywordMask() & ~TOON_LIGHT_FEATURE_ADDED; // 기본 몸이 지닌 모든 빛 갈래 비트. (더하는 갈래는 빼고, 지금 4095)
const TOON_DRAW_FEATURE_BIT_LIST = TOON_DRAW_FEATURE_LIST.map((name) => TOON_SHADER.readMaterialKeywordBit(name)); // 그리기 갈래 자리 → 그리기 낱말 비트. (TOON_DRAW_FEATURE_LIST 차례)
const TOON_DRAW_FEATURE_BIT_TABLE = System.Object.fromEntries(TOON_DRAW_FEATURE_LIST.map((name, index) => [name, TOON_DRAW_FEATURE_BIT_LIST[index]])); // 이름 → 그리기 낱말 비트.
const TOON_LIGHT_FEATURE_BIT_TABLE = System.Object.fromEntries(TOON_LIGHT_FEATURE_LIST.map((name) => [name, TOON_SHADER.readSceneKeywordBit(name)])); // 이름 → 빛 낱말 비트. (prewarmDrawQueue 의 lightFeatureList)
const TOON_AMBIENT_OCCLUSION_SAMPLER_NAME = "ambientOcclusionTexture"; // 모서리 어둠 몸 프로그램(TOON_AMBIENT_OCCLUSION)만 쓰는 샘플러.

//==============================================================================
// 몸 조각 셰이더가 한 프로그램에서 쓸 수 있는 샘플러 수.
// - WebGL2 가 보장하는 MAX_TEXTURE_IMAGE_UNITS 최솟값이 16 이다. (러스트 판의 GL 3.3 도 GL_MAX_TEXTURE_IMAGE_UNITS 최솟값 16 이라 같은 한도)
//   데스크탑 GPU 는 32 라 넘어도 돌지만 16 인 기기(맥의 크롬, 모바일)는 링크에 실패한다. 렌더러는 기기와 상관없이 이 값으로 센다.
// - 머티리얼 텍스처(ToonMaterial 유니폼 조각의 sampler)와 그 그리기가 켠 내장 샘플러를 더해 넘으면 그 그리기를 건너뛰고 알린다. (readToonSolidSamplerCount)
//==============================================================================
export const TOON_MAXIMUM_SOLID_SAMPLERS = SHADER_MAXIMUM_SAMPLERS;

//==============================================================================
// 두 낱말이 켠 내장 샘플러 수. (모서리 어둠은 빼고)
//==============================================================================
/**
 * @param { number } featureMask - 그리기 낱말.
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { number } 내장 샘플러 수.
 */
function readBuiltinSamplerCount(featureMask, lightFeatureMask) {
	return TOON_SHADER.readSamplerCount(featureMask, lightFeatureMask);
}

//==============================================================================
// 두 낱말이 켠 내장 샘플러 이름. (알림 글, 모서리 어둠은 빼고)
//==============================================================================
/**
 * @param { number } featureMask - 그리기 낱말.
 * @param { number } lightFeatureMask - 빛 낱말.
 * @returns { Array<string> } 셰이더의 샘플러 이름.
 */
function readBuiltinSamplerNames(featureMask, lightFeatureMask) {
	return TOON_SHADER.readSamplerNameList(featureMask, lightFeatureMask);
}
const TOON_FULL_BUILTIN_SAMPLER_COUNT = readBuiltinSamplerCount(TOON_DRAW_FEATURE_ALL, TOON_LIGHT_FEATURE_ALL); // 모든 갈래를 켠 몸 프로그램의 내장 샘플러 수. (모서리 어둠은 빼고)

//==============================================================================
// 머티리얼의 샘플러 수. (null 이면 0)
//==============================================================================
/**
 * @param { ToonMaterial | null } material - 머티리얼.
 * @returns { number } 유니폼 조각이 선언한 샘플러 수.
 */
function readMaterialSamplerCount(material) {
	return material !== null ? material.getSamplerCount() : 0;
}

//==============================================================================
// 몸 조각 셰이더가 쓸 샘플러 수. (composeToonProgramSources 와 같은 인자로 지은 몸 프로그램, 머티리얼 텍스처와 내장 샘플러를 더한 것)
// - TOON_MAXIMUM_SOLID_SAMPLERS 를 넘는 조합은 렌더러가 짓지 않고 그 그리기를 건너뛰며 알린다. 게임이 머티리얼을 짤 때 미리 셀 수 있다.
// - 머티리얼 텍스처는 유니폼 조각의 sampler 선언을 센다. (ToonMaterial.getSamplerCount, 쓰지 않는 선언도 센다)
// - 내장 샘플러는 지우지 않은 갈래가 쓰는 것이다. 모든 갈래를 켠 몸은 13 개(모서리 어둠이면 14 개)라 머티리얼 텍스처는 셋(둘)까지 쓸 수 있고, 그리기가 켠 갈래가 적으면 그만큼 더 쓸 수 있다.
// - 더하는 갈래는 enabledFeatures 에 준 것만 센다. (rampRowControl, parallax, dissolve 는 컨트롤 텍스처를 읽지만 머리카락 이동과 같은 샘플러라 같이 켜도 하나다, hatching 은 해칭 무늬 하나, uvMotion 은 움직임 마스크 하나를 더한다)
//==============================================================================
/**
 * @param { ToonMaterial | null } material - 셰이더 조각을 끼울 머티리얼. (null 이면 빈 조각)
 * @param { boolean } [isAmbientOcclusion] - 모서리 어둠 몸 프로그램인지. (기본 false)
 * @param { Array<string> } [disabledFeatures] - 지울 기능 갈래. (composeToonProgramSources 의 disabledFeatures, 기본은 없음)
 * @param { Array<string> } [enabledFeatures] - 넣을 더하는 갈래. (composeToonProgramSources 의 enabledFeatures, 기본은 없음, 모르는 이름이면 던진다)
 * @returns { number } 몸 조각 셰이더가 쓰는 샘플러 수.
 * @example <caption>텍스처 넷을 쓰는 머티리얼이 몇 갈래까지 같이 켤 수 있는지 세기</caption>
 * import { ToonMaterial, readToonSolidSamplerCount, TOON_MAXIMUM_SOLID_SAMPLERS } from "./vanilla.js";
 * const material = new ToonMaterial({ name: "layered", uniformChunk: "uniform sampler2D layerTextures[4];\n" });
 * const allFeatures = readToonSolidSamplerCount(material);
 * const plain = readToonSolidSamplerCount(material, false, ["baseTexture", "emissiveTexture", "decalTexture", "matcap", "angelRing", "normalMap", "maskTexture", "shadeColorTexture", "faceShadowTexture", "hairHighlight", "hairShiftTexture"]);
 * if (allFeatures !== 17 || plain !== 7 || plain > TOON_MAXIMUM_SOLID_SAMPLERS) {
 * 	throw new Error("unexpected sampler count " + allFeatures + " " + plain);
 * }
 */
export function readToonSolidSamplerCount(material, isAmbientOcclusion = false, disabledFeatures = [], enabledFeatures = []) {
	let featureMask = TOON_DRAW_FEATURE_ALL;
	let lightFeatureMask = TOON_LIGHT_FEATURE_ALL;
	for (const feature of enabledFeatures) {
		if (!TOON_ADDED_FEATURE_LIST.includes(feature)) {
			throw new System.Error(`unknown toon shader added feature: ${feature}`);
		}
	}
	for (const feature of readActiveAddedFeatures(enabledFeatures, disabledFeatures)) {
		if (TOON_DRAW_FEATURE_BIT_TABLE[feature] !== undefined) {
			featureMask |= TOON_DRAW_FEATURE_BIT_TABLE[feature];
		}
		else {
			lightFeatureMask |= TOON_LIGHT_FEATURE_BIT_TABLE[feature];
		}
	}
	for (const feature of disabledFeatures) {
		if (TOON_DRAW_FEATURE_BIT_TABLE[feature] !== undefined) {
			featureMask &= ~TOON_DRAW_FEATURE_BIT_TABLE[feature];
		}
		else if (TOON_LIGHT_FEATURE_BIT_TABLE[feature] !== undefined) {
			lightFeatureMask &= ~TOON_LIGHT_FEATURE_BIT_TABLE[feature];
		}
		else {
			throw new System.Error(`unknown toon shader feature: ${feature}`);
		}
	}
	return readMaterialSamplerCount(material) + readBuiltinSamplerCount(featureMask, lightFeatureMask) + (isAmbientOcclusion ? 1 : 0);
}

// 몸 조각 셰이더의 재질 블록. (그리기마다 값이 같은 블록 하나, 바인딩 MATERIAL_BLOCK_BINDING, 알파 시험 그림자 깊이 조각 셰이더도 같은 블록을 읽는다)
const MATERIAL_BLOCK_CHUNK = `layout(std140) uniform ToonDrawMaterial {
	vec4 tintColor;
	vec4 emissiveColor;
	vec4 uvTransform;
	vec4 decalUvTransform;
	vec4 decalColor;
	vec4 angelRingSettings;
	vec3 textureEnabled;
	float tintAmount;
	vec3 matcapSettings;
	float alpha;
	vec3 angelRingColor;
	float glowScale;
	vec2 highlightScale;
	float colorScale;
	float softEdge;
	float alphaCutoff;
	float premultipliedOutput;
	float receivesShadow;
	float shadeOffset;
	vec4 normalSettings;
	vec4 surfaceSettings;
	vec4 faceForwardSettings;
	vec4 faceRightSettings;
	vec4 hairHighlightColor;
	vec4 hairHighlightSecondaryColor;
	vec4 hairHighlightShape;
	vec4 hairHighlightSettings;
};
`;

// 여러 셰이딩 모형의 몸 조각 셰이더가 같이 쓰는 함수 조각. (툰 몸의 머리와 메시 꼴 Lit, Unlit 이 같은 글을 쓴다, meshshaders.js, 점광 그림자 받기는 LOCAL_SHADOW_GLSL)
// - COLOR_SPACE_CHUNK: 색 공간 바꾸기와 내보내기. (toLinear, toSurfaceColor, toOutput, 프레임 블록의 hdrOutput)
export const COLOR_SPACE_CHUNK = `#ifdef VANILLA_COLOR_SPACE_LINEAR
vec3 toLinear(vec3 color) {
	vec3 value = max(color, vec3(0.0));
	return mix(value / 12.92, pow((value + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), value));
}
vec3 toSurfaceColor(vec3 color) {
	return toLinear(color);
}
vec3 toOutput(vec3 color) {
	if (hdrOutput > 0.5) {
		return max(color, vec3(0.0));
	}
	vec3 value = clamp(color, 0.0, 1.0);
	return mix(value * 12.92, 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), value));
}
#else
vec3 toLinear(vec3 color) {
	return pow(color, vec3(2.2));
}
vec3 toSurfaceColor(vec3 color) {
	return color;
}
vec3 toOutput(vec3 color) {
	if (hdrOutput > 0.5) {
		return max(color, vec3(0.0));
	}
	return pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
}
#endif
`;
// - SUN_SHADOW_CHUNK: 해 그림자 받기. (readShadow, TOON_USES_SOFT_SHADOW 와 TOON_NO_SHADOW_COMPARE 를 부르는 셰이더가 정한다)
export const SUN_SHADOW_CHUNK = `float readShadow() {
	if (shadowEnabled < 0.5) {
		return 1.0;
	}
	vec3 projected = lightSpacePosition.xyz / lightSpacePosition.w * 0.5 + 0.5;
	if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z > 1.0) {
		return 1.0;
	}
#ifdef TOON_NO_SHADOW_COMPARE
	return mix(1.0, readPercentageCloserSoftShadow(shadowTexture, projected, shadowTexelSize, shadowFilterSettings, gl_FragCoord.xy), shadowStrength);
#else
	if (!TOON_USES_SOFT_SHADOW) {
		return mix(1.0, texture(shadowTexture, projected), shadowStrength);
	}
	float lit = 0.0;
	for (int offsetY = -1; offsetY <= 1; ++offsetY) {
		for (int offsetX = -1; offsetX <= 1; ++offsetX) {
			lit += textureLod(shadowTexture, vec3(projected.xy + vec2(float(offsetX), float(offsetY)) * shadowTexelSize, projected.z), 0.0);
		}
	}
	return mix(1.0, lit / 9.0, shadowStrength);
#endif
}
`;
// - VIEW_DIRECTION_CHUNK: 면에서 카메라 쪽 방향. (원근은 눈의 자리에서, 직교는 보는 방향)
export const VIEW_DIRECTION_CHUNK = `vec3 readViewDirection() {
	if (cameraPosition.w > 0.5) {
		return normalize(cameraPosition.xyz - worldPosition);
	}
	return -cameraForward;
}
`;
// - AMBIENT_OCCLUSION_CHUNK: 모서리 어둠 텍스처 읽기. (TOON_AMBIENT_OCCLUSION 이 없으면 1)
export const AMBIENT_OCCLUSION_CHUNK = `float readAmbientOcclusion() {
#ifdef TOON_AMBIENT_OCCLUSION
	if (alpha * tintColor.a < 1.0) {
		return 1.0;
	}
	vec4 occlusion = texelFetch(ambientOcclusionTexture, ivec2(gl_FragCoord.xy - ambientOcclusionOrigin), 0);
	float depth = dot(floor(occlusion.gba * 255.0 + 0.5), vec3(65536.0, 256.0, 1.0)) / 16777215.0;
	return abs(depth - gl_FragCoord.z) <= 0.0000153 ? occlusion.r : 1.0;
#else
	return 1.0;
#endif
}
`;

// - AMBIENT_OCCLUSION_COLOR_GLSL: 보임(1 이면 트임)을 바탕빛에 곱할 색으로 바꾸기. (색을 건 몸에만 넣는다, 툰과 Lit 이 같은 글)
//   고정 색이면 mix(색, 1, 보임) 이다. (가린 곳이 검정 대신 그 색이 된다, 붕괴3rd 의 'Anime style AO', https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd 47 쪽 "HVS color shift")
//   w 가 1 이면 다중 반사 G(A, ρ) = a A³ - b A² + c A, a = 2.0404 ρ - 0.3324, b = 4.7951 ρ - 0.6417, c = 2.7552 ρ + 0.6903 과 보임 가운데 큰 쪽이다. (ρ 는 바탕색)
//   밝은 바탕색은 가린 곳에서도 빛이 다시 튀어 덜 어둡고 제 색으로 물든다. (Jimenez, Wu, Pesce, Jarabo 2016 "Practical Realtime Strategies for Accurate Indirect Occlusion" 식 33, 모서리 어둠의 셈과 같은 논문)
//   보임이 1 이면 둘 다 정확히 1 이다. (식은 1 에서 0.9996 ~ 1.0001 이라 1 로 자른다)
export const AMBIENT_OCCLUSION_COLOR_GLSL = `// 모서리 어둠의 색. (rgb 선형 색, w 1 이면 다중 반사)
uniform vec4 ambientOcclusionColor;
vec3 readAmbientOcclusionColor(float visibility, vec3 albedo) {
	if (ambientOcclusionColor.w > 0.5) {
		vec3 reflectance = clamp(albedo, 0.0, 1.0);
		vec3 cubicTerm = 2.0404 * reflectance - 0.3324;
		vec3 squareTerm = 4.7951 * reflectance - 0.6417;
		vec3 linearTerm = 2.7552 * reflectance + 0.6903;
		return min(max(vec3(visibility), ((visibility * cubicTerm - squareTerm) * visibility + linearTerm) * visibility), vec3(1.0));
	}
	return mix(ambientOcclusionColor.rgb, vec3(1.0), visibility);
}
`;

// 몸을 그리는 조각 셰이더의 머리. (유니폼, 표면과 빛 구조, 공용 함수)
const SOLID_FRAGMENT_HEAD = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
${SOLID_FEATURE_CHUNK}${FRAME_BLOCK_CHUNK}in vec3 worldPosition;
in vec3 localPosition;
in vec3 worldNormal;
in vec3 surfaceColor;
in vec2 surfaceMaterial;
in vec4 surfaceDetail;
in vec2 surfaceUv;
in vec2 surfaceUv1;
in vec4 surfaceTint;
in vec4 surfaceEmissive;
in vec4 lightSpacePosition;
uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform vec3 fillDirection;
uniform vec3 fillColor;
uniform vec4 rimLight;
uniform vec2 rimShape;
uniform vec3 specularLight;
uniform vec3 specularColor;
uniform float energyNormalized;
uniform float lightIntensityLimit;
uniform int shadeStopCount;
uniform float shadeStopPositions[8];
uniform float shadeStopFeathers[8];
uniform vec3 shadeStopColors[8];
uniform float shadeHalfLambert;
uniform float rampTextureEnabled;
uniform sampler2D rampTexture;
uniform int pointLightCount;
uniform vec4 pointLightPositions[8];
uniform vec3 pointLightColors[8];
uniform vec3 pointLightShapes[8];
uniform vec4 pointLightSpots[8];
uniform vec2 pointLightCones[8];
uniform int pointLightCulledMask;
uniform sampler2DShadow localShadowTexture;
uniform vec4 lightColorUsage;
uniform vec3 lightColorUsageExtra;
uniform vec4 shadeRimLight;
#ifdef TOON_AMBIENT_OCCLUSION
uniform sampler2D ambientOcclusionTexture;
#endif
${MATERIAL_BLOCK_CHUNK}uniform sampler2D baseColorTexture;
uniform sampler2D emissiveTexture;
uniform sampler2D decalTexture;
uniform sampler2D matcapTexture;
uniform sampler2D angelRingTexture;
uniform sampler2D normalMapTexture;
uniform sampler2D surfaceMaskTexture;
uniform sampler2D shadeColorTexture;
uniform sampler2D faceShadowTexture;
uniform sampler2D controlTexture;
#ifdef TOON_NO_SHADOW_COMPARE
uniform highp sampler2D shadowTexture;
${SHADOW_PCSS_GLSL}#else
uniform sampler2DShadow shadowTexture;
#endif
out vec4 fragmentColor;
const float RECIPROCAL_PI = 0.3183098862;
struct ToonSurface {
	vec3 baseColor;
	float alpha;
	vec3 emission;
	vec3 normal;
	float glow;
	bool isUnlit;
	vec4 detail;
	vec2 uv;
	vec2 uv1;
	vec3 localPosition;
	vec3 worldPosition;
	vec3 viewDirection;
	float shadeOffset;
	float specularMask;
	float rimMask;
	float matcapMask;
};
struct ToonLighting {
	vec3 irradiance;
	vec3 specular;
	vec3 rim;
	float shadow;
	float sunLevel;
};
${COLOR_SPACE_CHUNK}float readLuminance(vec3 color) {
	return dot(color, vec3(0.2126, 0.7152, 0.0722));
}
float readLightIntensity(vec3 color) {
	return dot(color, vec3(0.299, 0.587, 0.114));
}
vec3 readLimitedDirectionalColor(vec3 color) {
	float energyScale = energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0;
	return TOON_USES_INTENSITY_LIMIT ? clamp(color * energyScale, 0.0, 1.0) / energyScale : color;
}
vec3 readLimitedLocalColor(vec3 color) {
	float energyScale = energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0;
	return TOON_USES_INTENSITY_LIMIT ? color * min(1.0, 1.0 / max(0.001, readLightIntensity(color * energyScale))) : color;
}
${SUN_SHADOW_CHUNK}${LOCAL_SHADOW_GLSL}vec3 readLightColor(vec3 color, float usage) {
	return mix(vec3(readLightIntensity(color)), color, usage);
}
float readToonCoordinate(float cosine, float offset) {
	return (shadeHalfLambert > 0.5 ? cosine * 0.5 + 0.5 : max(cosine, 0.0)) + offset;
}
vec3 readShadeRamp(float coordinate) {
	if (TOON_USES_RAMP_TEXTURE) {
#ifdef VANILLA_COLOR_SPACE_LINEAR
		return textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb;
#else
		return toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb);
#endif
	}
	if (!TOON_USES_SHADE_STOPS) {
		return vec3(clamp(coordinate, 0.0, 1.0));
	}
	float edgeWidth = max(fwidth(coordinate), 0.0001);
	vec3 color = shadeStopColors[0];
	for (int index = 1; index < 8; ++index) {
		if (index >= shadeStopCount) {
			break;
		}
		float feather = max(shadeStopFeathers[index], edgeWidth);
		color = mix(color, shadeStopColors[index], clamp((coordinate - shadeStopPositions[index] + feather) / feather, 0.0, 1.0));
	}
	return color;
}
vec3 readShadeRampWithWidth(float coordinate, float edgeWidth) {
	if (TOON_USES_RAMP_TEXTURE) {
#ifdef VANILLA_COLOR_SPACE_LINEAR
		return textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb;
#else
		return toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb);
#endif
	}
	if (!TOON_USES_SHADE_STOPS) {
		return vec3(clamp(coordinate, 0.0, 1.0));
	}
	vec3 color = shadeStopColors[0];
	for (int index = 1; index < 8; ++index) {
		if (index >= shadeStopCount) {
			break;
		}
		float feather = max(shadeStopFeathers[index], edgeWidth);
		color = mix(color, shadeStopColors[index], clamp((coordinate - shadeStopPositions[index] + feather) / feather, 0.0, 1.0));
	}
	return color;
}
vec2 readShadeLevelRange() {
	float bottom = 0.0;
	float top = 0.0;
	if (TOON_USES_RAMP_TEXTURE) {
#ifdef VANILLA_COLOR_SPACE_LINEAR
		bottom = readLuminance(textureLod(rampTexture, vec2(0.0, 0.5), 0.0).rgb);
		top = readLuminance(textureLod(rampTexture, vec2(1.0, 0.5), 0.0).rgb);
#else
		bottom = readLuminance(toLinear(textureLod(rampTexture, vec2(0.0, 0.5), 0.0).rgb));
		top = readLuminance(toLinear(textureLod(rampTexture, vec2(1.0, 0.5), 0.0).rgb));
#endif
	}
	else if (!TOON_USES_SHADE_STOPS) {
		return vec2(0.0);
	}
	else {
		bottom = readLuminance(shadeStopColors[0]);
		// 마지막 칸은 고리로 찾는다. (색 칸이 0 개일 때 동적 첨자 shadeStopColors[shadeStopCount - 1] 읽기가 아이폰 SE2 (A13) 의 GPU 프로세스를 죽였다)
		top = readLuminance(shadeStopColors[0]);
		for (int index = 1; index < 8; ++index) {
			if (index < shadeStopCount) {
				top = readLuminance(shadeStopColors[index]);
			}
		}
	}
	return vec2(bottom, top);
}
float readShadeLevelWithRange(vec3 rampColor, float cosine, vec2 range) {
	if (!TOON_USES_RAMP_TEXTURE && !TOON_USES_SHADE_STOPS) {
		return clamp(cosine, 0.0, 1.0);
	}
	return clamp((readLuminance(rampColor) - range.x) / max(range.y - range.x, 0.0001), 0.0, 1.0);
}
float readShadeLevel(vec3 rampColor, float cosine) {
	return readShadeLevelWithRange(rampColor, cosine, readShadeLevelRange());
}
float readToonSpecular(vec3 normal, vec3 toLight, vec3 viewDirection) {
	vec3 halfway = normalize(toLight + viewDirection);
	float blinn = pow(max(dot(normal, halfway), 0.0), specularLight.y);
	float edgeWidth = max(fwidth(blinn), 0.0001);
	return mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, blinn), blinn, specularLight.z);
}
float readToonSpecularWithWidth(float blinn, float edgeWidth) {
	return mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, blinn), blinn, specularLight.z);
}
${VIEW_DIRECTION_CHUNK}${AMBIENT_OCCLUSION_CHUNK}`;

// 몸을 그리는 조각 셰이더의 몸통. (표면 → 표면 조각 → 틴트 → 빛 → 빛 조각 → 합치기)
//   그늘 색 텍스처, 얼굴 그림자 맵, 머리카락 결 접선과 이동 잡음은 readSurface 가 읽어 아래 칸에 두고 빛 셈과 합치기가 쓴다.
//   (텍스처 읽기와 화면 미분을 모든 화소가 함께 도는 표면 셈에 모은다. 빛 셈은 빛 받지 않음 갈래 안이라 쿼드 이웃이 건너뛸 수 있다)
const SOLID_FRAGMENT_BODY = `vec3 shadeColorTexel;
float faceLitAmount;
vec3 hairStrandTangent;
float hairShiftNoise;
// 화면 미분 접선 틀. (모형에 접선 어트리뷰트가 없어도 됨, Mikkelsen "Bump Mapping Unparametrized Surfaces on the GPU", 노멀 맵과 머리카락 결이 같이 쓴다)
// 열은 u 쪽 접선, v 쪽 접선, 노멀이다. 두 접선은 긴 쪽을 1 로 맞춘 같은 배다.
mat3 readTangentFrame(vec3 normal, vec2 uv) {
	vec3 positionDx = dFdx(worldPosition);
	vec3 positionDy = dFdy(worldPosition);
	vec2 uvDx = dFdx(uv);
	vec2 uvDy = dFdy(uv);
	vec3 crossDy = cross(positionDy, normal);
	vec3 crossDx = cross(normal, positionDx);
	vec3 tangent = crossDy * uvDx.x + crossDx * uvDy.x;
	vec3 bitangent = crossDy * uvDx.y + crossDx * uvDy.y;
	float frameScale = inversesqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-12));
	return mat3(tangent * frameScale, bitangent * frameScale, normal);
}
// 머리카락 한 겹의 툰 하이라이트. (Scheuermann, ATI 2004 "Hair Rendering and Shading": 접선을 노멀 쪽으로 옮겨 Kajiya-Kay 셈, 문턱 0.5 의 띠로 끊는다)
float readHairStrand(vec3 tangent, vec3 normal, vec3 halfway, float shift, float exponent) {
	vec3 shiftedTangent = tangent + normal * shift;
	shiftedTangent *= inversesqrt(max(dot(shiftedTangent, shiftedTangent), 1e-12));
	float tangentHalfway = dot(shiftedTangent, halfway);
	float strand = smoothstep(-1.0, 0.0, tangentHalfway) * pow(sqrt(max(1.0 - tangentHalfway * tangentHalfway, 0.0)), exponent);
	return smoothstep(0.5 - hairHighlightSettings.x, 0.5 + hairHighlightSettings.x, strand);
}
ToonSurface readSurface() {
	ToonSurface surface;
#ifdef VANILLA_COLOR_SPACE_LINEAR
	vec3 color = toLinear(surfaceColor) * toLinear(surfaceTint.rgb);
#else
	vec3 color = surfaceColor * surfaceTint.rgb;
#endif
	float opacity = alpha * tintColor.a * surfaceTint.a;
	vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
	if (TOON_USES_BOX_PROJECTION) {
		// 상자 투영: UV 없는 모형을 모형 좌표의 면 노멀이 가장 큰 축의 나머지 두 좌표 x boxProjectionScale 로 읽는다. (유니티 Triplanar, 언리얼 WorldAlignedTexture 와 같은 뜻, 면마다 한 축)
		// 세 축이 비기는 면(팔면체처럼 45 도)은 화면 미분의 오차로 화소마다 축이 갈려 지글거리니, 합의 0.2 %, 0.1 % 를 x, y 에 더해 x, y, z 차례로 고른다.
		vec3 localFace = abs(cross(dFdx(localPosition), dFdy(localPosition)));
		localFace += vec3(0.002, 0.001, 0.0) * (localFace.x + localFace.y + localFace.z);
		vec2 boxUv = localFace.x >= localFace.y && localFace.x >= localFace.z ? localPosition.zy : (localFace.y >= localFace.z ? localPosition.xz : localPosition.xy);
		uv = boxUv * normalSettings.z * uvTransform.zw + uvTransform.xy;
	}
	if (TOON_USES_BASE_TEXTURE) {
		vec4 texel = texture(baseColorTexture, uv);
		color *= texel.rgb;
		opacity *= texel.a;
	}
	vec3 emission = toLinear(emissiveColor.rgb) * emissiveColor.a;
#ifdef VANILLA_COLOR_SPACE_LINEAR
	if (TOON_USES_EMISSIVE_TEXTURE) {
		emission *= texture(emissiveTexture, uv).rgb;
	}
	if (TOON_USES_DECAL_TEXTURE) {
		vec4 decal = texture(decalTexture, surfaceUv * decalUvTransform.zw + decalUvTransform.xy);
		vec3 decalTint = decal.rgb * toLinear(decalColor.rgb);
		color = mix(color, decalTint, decal.a);
		emission += decalTint * decal.a * decalColor.a;
	}
#else
	if (TOON_USES_EMISSIVE_TEXTURE) {
		emission *= toLinear(texture(emissiveTexture, uv).rgb);
	}
	if (TOON_USES_DECAL_TEXTURE) {
		vec4 decal = texture(decalTexture, surfaceUv * decalUvTransform.zw + decalUvTransform.xy);
		vec3 decalTint = decal.rgb * decalColor.rgb;
		color = mix(color, decalTint, decal.a);
		emission += toLinear(decalTint) * decal.a * decalColor.a;
	}
#endif
	surface.baseColor = color;
	surface.alpha = opacity;
	surface.emission = emission + toLinear(surfaceEmissive.rgb) * surfaceEmissive.a;
	surface.normal = normalize(worldNormal);
	if (TOON_USES_HAIR_HIGHLIGHT) {
		// 머리카락 결 접선: 노멀 맵과 같은 화면 미분 틀의 v 쪽(hairTangentAxis "v", 기본)이나 u 쪽("u") 접선이다. (정점 꼴 그대로, 붕괴3rd "Anisotropic lighting using Tangent")
		// 이동 텍스처의 R 은 텍셀마다 두 겹의 이동에 더할 잡음이다. (0 ~ 1 을 -0.5 ~ 0.5 로)
		mat3 hairFrame = readTangentFrame(surface.normal, uv);
		vec3 strandTangent = hairHighlightSettings.y > 0.5 ? hairFrame[0] : hairFrame[1];
		hairStrandTangent = strandTangent * inversesqrt(max(dot(strandTangent, strandTangent), 1e-12));
		hairShiftNoise = 0.0;
		if (TOON_USES_HAIR_SHIFT_TEXTURE) {
			hairShiftNoise = (texture(controlTexture, uv).r - 0.5) * hairHighlightSettings.z;
		}
	}
	if (TOON_USES_NORMAL_MAP) {
		// 노멀 맵: 접선 틀을 화면 미분으로 셈한다. (readTangentFrame)
		// normalSettings.y(normalScale) 는 맵 노멀의 xy 배다. (glTF normalTexture.scale, 유니티 노멀 맵 세기와 같은 셈)
		// normalSettings.x 가 2 면 두 채널(BC5) 맵이라 xy 에서 z 를 되살린다.
		vec3 mapNormal = texture(normalMapTexture, uv).xyz * 2.0 - 1.0;
		if (normalSettings.x > 1.5) {
			mapNormal.z = sqrt(max(0.0, 1.0 - dot(mapNormal.xy, mapNormal.xy)));
		}
		surface.normal = normalize(readTangentFrame(surface.normal, uv) * vec3(mapNormal.xy * normalSettings.y, mapNormal.z));
	}
	surface.glow = surfaceMaterial.x;
	surface.isUnlit = surfaceMaterial.y > 0.5;
	surface.detail = surfaceDetail;
	surface.uv = surfaceUv;
	surface.uv1 = surfaceUv1;
	surface.localPosition = localPosition;
	surface.worldPosition = worldPosition;
	surface.viewDirection = readViewDirection();
	surface.shadeOffset = shadeOffset;
	surface.specularMask = highlightScale.x;
	surface.rimMask = highlightScale.y;
	surface.matcapMask = 1.0;
	if (TOON_USES_MASK_TEXTURE) {
		// 마스크 텍스처: R 은 하이라이트, G 는 림, B 는 매트캡 세기에 곱한다. A 는 뒤 판을 위해 비워 둔다. (유니티 툰 셰이더의 High Color Mask, Rim Light Mask, MatCap Mask 를 한 장에, UV 는 노멀 맵과 같다)
		vec3 mask = texture(surfaceMaskTexture, uv).rgb;
		surface.specularMask *= mask.r;
		surface.rimMask *= mask.g;
		surface.matcapMask = mask.b;
	}
	if (TOON_USES_SHADE_COLOR_TEXTURE) {
		// 그늘 색 텍스처: 합치기가 해를 받는 몫으로 그늘 쪽 바탕색을 섞는다. (UV 는 노멀 맵과 같다)
#ifdef VANILLA_COLOR_SPACE_LINEAR
		shadeColorTexel = texture(shadeColorTexture, uv).rgb;
#else
		shadeColorTexel = toLinear(texture(shadeColorTexture, uv).rgb);
#endif
	}
	if (TOON_USES_FACE_SHADOW_TEXTURE) {
		// 얼굴 그림자 맵: 해 방향을 머리의 수평면(faceForward, faceRight 가 펼친 면)에 내려 앞에서 얼마나 돌았는지를 텍스처 문턱(R)과 견준다.
		// 텍스처는 빛이 오른쪽(faceRight)에서 올 때를 그린 것이고 해가 왼쪽이면 u 를 뒤집어 읽는다. (하이파이 러시, 명조, 언리얼 툰의 거리장 램프 오프셋)
		vec3 faceForward = faceForwardSettings.xyz;
		vec3 faceRight = faceRightSettings.xyz;
		vec3 faceUp = normalize(cross(faceForward, faceRight));
		vec3 toSun = -normalize(sunDirection);
		vec3 sunFlat = toSun - faceUp * dot(toSun, faceUp);
		sunFlat *= inversesqrt(max(dot(sunFlat, sunFlat), 1e-12));
		float lightAmount = 1.0 - (dot(sunFlat, faceForward) * 0.5 + 0.5);
		vec2 faceUv = dot(sunFlat, faceRight) < 0.0 ? vec2(1.0 - uv.x, uv.y) : uv;
		faceLitAmount = smoothstep(-faceForwardSettings.w, faceForwardSettings.w, texture(faceShadowTexture, faceUv).r - lightAmount);
	}
	return surface;
}
ToonLighting readLighting(ToonSurface surface) {
	ToonLighting lighting;
	vec3 normal = surface.normal;
	vec3 viewDirection = surface.viewDirection;
	float shadow = TOON_USES_SHADOW ? readShadow() : 1.0;
	float specularNormalization = energyNormalized > 0.5 ? (specularLight.y + 8.0) * RECIPROCAL_PI / 8.0 : 1.0;
	bool hasSpecular = TOON_USES_SPECULAR;
	vec3 specularSum = vec3(0.0);
	vec3 sunLightColor = readLimitedDirectionalColor(sunColor);
	vec3 toSun = -normalize(sunDirection);
	float sunCosine = dot(normal, toSun);
	float sunCoordinate = readToonCoordinate(sunCosine, surface.shadeOffset) * shadow;
	float sunLevelCosine = sunCosine * shadow;
	if (TOON_USES_FACE_SHADOW_TEXTURE) {
		// 얼굴 그림자 맵: 해의 램프 자리와 받는 몫을 노멀 대신 얼굴 문턱으로 정한다. (채움빛, 점광, 그림자 맵은 그대로)
		sunCoordinate = faceLitAmount * shadow;
		sunLevelCosine = sunCoordinate;
	}
	vec3 sunRamp = readShadeRamp(sunCoordinate);
	vec2 shadeLevelRange = readShadeLevelRange();
	float sunLevel = readShadeLevelWithRange(sunRamp, sunLevelCosine, shadeLevelRange);
#ifdef TOON_AMBIENT_OCCLUSION
	// 직접 빛의 가림. (1 - 몫 x (1 - 보임), 칸을 고른 뒤 해, 채움빛, 점광의 확산과 반사광에 곱한다, 몫 0 이나 트인 곳은 정확히 1)
	float ambientOcclusion = readAmbientOcclusion();
	float directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - ambientOcclusion);
#else
	const float directOcclusion = 1.0;
#endif
	vec3 sunLight = sunRamp * directOcclusion * mix(readLightColor(sunLightColor, lightColorUsage.y), readLightColor(sunLightColor, lightColorUsage.x), sunLevel);
#ifdef TOON_AMBIENT_OCCLUSION
	vec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5) * ambientOcclusion;
#else
	vec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5);
#endif
	if (hasSpecular) {
		specularSum += readLightColor(sunLightColor, lightColorUsage.z) * directOcclusion * readToonSpecular(normal, toSun, viewDirection) * sunLevel;
	}
	vec3 toFill = -normalize(fillDirection);
	float fillCosine = dot(normal, toFill);
	irradiance += readLightColor(readLimitedDirectionalColor(fillColor), lightColorUsage.x) * directOcclusion * readShadeLevelWithRange(readShadeRamp(readToonCoordinate(fillCosine, surface.shadeOffset)), fillCosine, shadeLevelRange);
	// 물체별 빛 목록. (렌더러가 이 그리기의 경계에 반지름이 닿지 않는 점광의 비트를 pointLightCulledMask 에 켜 넘긴다, 그 빛은 어느 화소에서도 아래의 반지름 밖 건너뛰기에 걸려 기여가 0 이라 통째로 건너뛴다)
	// - 비트는 그리기마다 같아 모든 화소가 같은 갈래를 돈다. (도함수가 그대로 정해진다, 값을 올리지 않은 프로그램은 0 이라 모든 빛을 돈다)
	// - 점광이 없는 빛 묶음의 몸은 고리를 통째로 뺀다. (TOON_NO_POINT_LIGHTS, 유니티 URP 의 _ADDITIONAL_LIGHTS 키워드처럼 점광 그림자 샘플러도 빠진다)
#ifndef TOON_NO_POINT_LIGHTS
	int pointLightActiveMask = ~pointLightCulledMask & ((1 << pointLightCount) - 1);
	for (int index = 0; index < 8; ++index) {
		if (index >= pointLightCount) {
			break;
		}
		if ((pointLightActiveMask >> index) == 0) {
			break;
		}
		if (((pointLightActiveMask >> index) & 1) == 0) {
			continue;
		}
		vec3 toLight = pointLightPositions[index].xyz - surface.worldPosition;
		float lightDistance = length(toLight);
		vec3 lightDirection = toLight / max(lightDistance, 0.0001);
		float lightRange = pointLightPositions[index].w;
		vec3 shape = pointLightShapes[index];
		float lightShadow = 1.0;
		int shadowSlot = int(pointLightShadowSlots[index] + 0.5) - 1;
		// 갈래 조건만 따로 건다. (그림자 갈래를 끈 몸에서 셰이더 컴파일러가 상수 조건 갈래를 지워 localShadowTexture 가 활성 샘플러에서 빠진다, 크롬 158 ANGLE 은 && 의 상수를 접지 않아 남았다)
		if (TOON_USES_SHADOW) {
			if (shadowSlot >= 0) {
				lightShadow = readLocalShadow(shadowSlot, surface.worldPosition, normal);
			}
		}
		float cosine = (dot(normal, lightDirection) + shape.z) / (1.0 + shape.z);
		float rampCoordinate = readToonCoordinate(cosine, surface.shadeOffset) * lightShadow;
		// 도함수(fwidth)는 갈래 안에서 셈하면 쿼드 이웃이 건너뛴 화소에서 정해지지 않으니 모든 화소가 함께 도는 여기서 셈한다.
		float rampEdgeWidth = max(fwidth(rampCoordinate), 0.0001);
		float blinn = 0.0;
		float specularEdgeWidth = 1.0;
		if (hasSpecular) {
			blinn = pow(max(dot(normal, normalize(lightDirection + viewDirection)), 0.0), specularLight.y);
			specularEdgeWidth = max(fwidth(blinn), 0.0001);
		}
		// 반지름 밖(window 가 정확히 0)이면 이 빛의 기여가 0 이라 도함수 없는 무거운 셈을 건너뛴다.
		if (TOON_USES_POINT_RANGE && shape.y > 0.0 && lightDistance >= lightRange) {
			continue;
		}
		float window = 1.0;
		if (TOON_USES_POINT_RANGE) {
			window = clamp(1.0 - pow(lightDistance / lightRange, shape.y), 0.0, 1.0);
			window *= window;
		}
		float falloff = TOON_USES_POINT_DECAY ? window / max(pow(lightDistance, shape.x), 0.01) : window;
		vec4 spot = pointLightSpots[index];
		if (TOON_USES_POINT_SPOT) {
			vec2 cone = pointLightCones[index];
			float angular = clamp(dot(spot.xyz, -lightDirection) * cone.x + cone.y, 0.0, 1.0);
			falloff *= angular * angular;
		}
		float level = readShadeLevelWithRange(readShadeRampWithWidth(rampCoordinate, rampEdgeWidth), cosine * lightShadow, shadeLevelRange);
		vec3 pointColor = readLimitedLocalColor(pointLightColors[index] * falloff);
		irradiance += readLightColor(pointColor, lightColorUsage.x) * directOcclusion * level;
		if (hasSpecular) {
			specularSum += readLightColor(pointColor, lightColorUsage.z) * directOcclusion * readToonSpecularWithWidth(blinn, specularEdgeWidth) * level;
		}
	}
#endif
	lighting.irradiance = irradiance;
	lighting.specular = hasSpecular ? specularSum * specularColor * specularLight.x * specularNormalization : vec3(0.0);
	if (TOON_USES_HAIR_HIGHLIGHT) {
		// 머리카락 이방성 하이라이트: 두 겹(색, 지수, 이동)을 해의 받는 몫과 해 빛색에 곱해 반사광에 더한다. (합치기에서 specularMask, 마스크 텍스처 R 이 곱해짐)
		// 에너지 보존 셈이면 확산과 같은 1/π 를 곱해 해 세기에 대한 띠 밝기를 맞춘다.
		vec3 hairHalfway = normalize(toSun + viewDirection);
		vec3 hairPrimary = toLinear(hairHighlightColor.rgb) * (hairHighlightColor.w * readHairStrand(hairStrandTangent, normal, hairHalfway, hairHighlightShape.y + hairShiftNoise, hairHighlightShape.x));
		vec3 hairSecondary = toLinear(hairHighlightSecondaryColor.rgb) * (hairHighlightSecondaryColor.w * readHairStrand(hairStrandTangent, normal, hairHalfway, hairHighlightShape.w + hairShiftNoise, hairHighlightShape.z));
		float hairEnergyScale = energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0;
		lighting.specular += (hairPrimary + hairSecondary) * readLightColor(sunLightColor, lightColorUsage.z) * directOcclusion * sunLevel * hairEnergyScale;
	}
	lighting.rim = vec3(0.0);
	if (TOON_USES_RIM) {
		float rimTerm = pow(1.0 - clamp(dot(normal, viewDirection), 0.0, 1.0), rimLight.a);
		float edgeWidth = max(fwidth(rimTerm), 0.0001);
		float rim = mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, rimTerm), rimTerm, rimShape.x);
		lighting.rim = rimLight.rgb * mix(vec3(1.0), sunLightColor, lightColorUsage.w) * rim * mix(1.0, sunLevel, rimShape.y);
	}
	if (TOON_USES_SHADE_RIM) {
		float shadeRimTerm = pow(1.0 - clamp(dot(normal, viewDirection), 0.0, 1.0), shadeRimLight.a);
		float edgeWidth = max(fwidth(shadeRimTerm), 0.0001);
		float shadeRim = mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, shadeRimTerm), shadeRimTerm, rimShape.x);
		lighting.rim += shadeRimLight.rgb * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.x) * clamp(shadeRim - (sunCosine * 0.5 + 0.5), 0.0, 1.0);
	}
	lighting.shadow = shadow;
	lighting.sunLevel = sunLevel;
	return lighting;
}
void main() {
	ToonSurface surface = readSurface();
	applySurface(surface);
	// 알파 시험. (alphaCutoff 를 준 그리기의 몸만 버리기 문을 가진다, 그 밖은 TOON_NO_ALPHA_TEST 로 문이 없어 이른 깊이 시험이 그대로 걸린다, 유니티 URP 의 _ALPHATEST_ON 변형)
#ifndef TOON_NO_ALPHA_TEST
	if (alphaCutoff > 0.0 && surface.alpha < alphaCutoff) {
		discard;
	}
#endif
#ifdef VANILLA_COLOR_SPACE_LINEAR
	vec3 tintLinear = toLinear(tintColor.rgb);
	vec3 albedo = tintAmount < 0.0 ? surface.baseColor * tintLinear : mix(surface.baseColor, tintLinear, tintAmount);
#else
	vec3 tintedColor = tintAmount < 0.0 ? surface.baseColor * tintColor.rgb : mix(surface.baseColor, tintColor.rgb, tintAmount);
	vec3 albedo = toLinear(tintedColor);
#endif
	vec3 emission = surface.emission + albedo * surface.glow * glowScale;
	vec3 color;
	if (surface.isUnlit) {
		color = albedo + emission;
	}
	else {
		ToonLighting lighting = readLighting(surface);
		applyLight(surface, lighting);
		if (TOON_USES_SHADE_COLOR_TEXTURE) {
			// 그늘 색 텍스처: 그늘 쪽 바탕색을 multiply 면 바탕색 x 텍셀, replace 면 텍셀로 두고 해를 받는 몫으로 섞는다. (유니티 툰 셰이더 Shade Map, 길티기어 Xrd 틴트 텍스처, lilToon 그늘 색 텍스처)
			// mix(그늘, 바탕, 몫) 과 같은 값을 바탕 쪽에서 섞어 몫이 1 인 밝은 면은 바탕색 그대로다.
			vec3 shadeAlbedo = surfaceSettings.w > 0.5 ? shadeColorTexel : albedo * shadeColorTexel;
			albedo = mix(albedo, shadeAlbedo, 1.0 - lighting.sunLevel);
		}
		float diffuseScale = energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0;
		// 밝기 바닥: 확산 몫을 바탕색 x minimumBrightness 아래로 내리지 않는다. (lilToon 의 明るさの下限, 유니티 툰 셰이더의 최소 밝기와 같은 뜻, 0 이면 그대로)
		color = max(albedo * lighting.irradiance * diffuseScale, albedo * surfaceSettings.y) + lighting.specular * surface.specularMask + lighting.rim * surface.rimMask + emission;
	}
	// 보기 노멀과 해 빛색은 매캡과 천사 고리가 켜진 때만 쓰니 그 갈래 안에서 셈한다. (끄면 모든 화소가 셈하던 노멀 정규화와 빛 제한을 건너뜀, 값은 같다)
	if (TOON_USES_MATCAP) {
		vec3 viewNormal = normalize(viewRotation * surface.normal);
		vec3 sunLightColor = readLimitedDirectionalColor(sunColor);
#ifdef VANILLA_COLOR_SPACE_LINEAR
		vec3 matcap = texture(matcapTexture, vec2(viewNormal.x * 0.5 + 0.5, 0.5 - viewNormal.y * 0.5)).rgb * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);
#else
		vec3 matcap = toLinear(texture(matcapTexture, vec2(viewNormal.x * 0.5 + 0.5, 0.5 - viewNormal.y * 0.5)).rgb) * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);
#endif
		float matcapAmount = matcapSettings.y * surface.matcapMask;
		color = matcapSettings.z > 0.5 ? color + matcap * matcapAmount : color * mix(vec3(1.0), matcap, matcapAmount);
	}
	if (TOON_USES_ANGEL_RING) {
		vec3 viewNormal = normalize(viewRotation * surface.normal);
		vec3 sunLightColor = readLimitedDirectionalColor(sunColor);
		vec2 ringOffset = mix(viewNormal, vec3(0.0, 0.0, 1.0), angelRingSettings.y).xy * 0.5;
		vec2 ringNormal = vec2(ringOffset.x * cameraRoll.x + ringOffset.y * cameraRoll.y, ringOffset.y * cameraRoll.x - ringOffset.x * cameraRoll.y) + 0.5;
		vec2 ringUv = vec2(ringNormal.x, 1.0 - mix(1.0 - surface.uv1.y, ringNormal.y, angelRingSettings.z));
		vec4 ring = texture(angelRingTexture, ringUv);
#ifdef VANILLA_COLOR_SPACE_LINEAR
		vec3 ringColor = ring.rgb * angelRingColor * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.z);
#else
		vec3 ringColor = toLinear(ring.rgb) * angelRingColor * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.z);
#endif
		color = angelRingSettings.w > 0.5 ? color * (1.0 - ring.a) + ringColor * ring.a : color + ringColor;
	}
	float opacity = surface.alpha;
	if (softEdge > 0.0) {
		opacity *= pow(abs(dot(surface.normal, surface.viewDirection)), softEdge);
	}
	vec3 outputColor = toOutput(color * colorScale);
	if (premultipliedOutput > 0.5) {
		outputColor *= opacity;
	}
	fragmentColor = vec4(outputColor, opacity);
}
`;

// 바깥선 껍데기를 그리는 셰이더. (껍데기는 뒷면만 그려 몸 둘레에 테로 보인다)
const OUTLINE_VERTEX_BODY = `layout(std140) uniform ToonDrawOutline {
	vec4 outlineColor;
	vec3 outlineLightColor;
	float outlineWidthScale;
	float outlineOffsetZ;
	float alpha;
	float premultipliedOutput;
};
out float outlineTint;
void main() {
	ToonVertex vertex = readVertex();
	applyVertex(vertex);
	mat4 objectMatrix = vertex.modelMatrix * readSkinMatrix();
	vec3 basePosition = (objectMatrix * vec4(vertex.localPosition, 1.0)).xyz;
	vec3 offset = mat3(objectMatrix) * vertex.localNormal;
	float scale = outlineWidthScale;
	if (outlineDistanceScale.x > 0.0 && cameraPosition.w > 0.5) {
		scale *= clamp(distance(cameraPosition.xyz, basePosition) / outlineDistanceScale.x, outlineDistanceScale.y, outlineDistanceScale.z);
	}
	if (outlineFadeDistance.y > outlineFadeDistance.x && cameraPosition.w > 0.5) {
		scale *= smoothstep(outlineFadeDistance.y, outlineFadeDistance.x, distance(cameraPosition.xyz, vertex.modelMatrix[3].xyz));
	}
	vec3 position = basePosition + offset * scale;
	vec3 awayFromCamera = cameraPosition.w > 0.5 ? normalize(position - cameraPosition.xyz) : cameraForward;
	outlineTint = vertex.tint.a;
	gl_Position = viewProjectionMatrix * vec4(position + awayFromCamera * outlineOffsetZ, 1.0);
}
`;
const OUTLINE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
${FRAME_BLOCK_CHUNK}in float outlineTint;
layout(std140) uniform ToonDrawOutline {
	vec4 outlineColor;
	vec3 outlineLightColor;
	float outlineWidthScale;
	float outlineOffsetZ;
	float alpha;
	float premultipliedOutput;
};
out vec4 fragmentColor;
#ifdef VANILLA_COLOR_SPACE_LINEAR
vec3 toLinear(vec3 color) {
	vec3 value = max(color, vec3(0.0));
	return mix(value / 12.92, pow((value + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), value));
}
#endif
void main() {
#ifdef VANILLA_COLOR_SPACE_LINEAR
	vec3 color = (hdrOutput > 0.5 ? toLinear(outlineColor.rgb) : outlineColor.rgb) * outlineLightColor;
#else
	vec3 color = (hdrOutput > 0.5 ? pow(outlineColor.rgb, vec3(2.2)) : outlineColor.rgb) * outlineLightColor;
#endif
	float outputAlpha = outlineColor.a * alpha * outlineTint;
	if (premultipliedOutput > 0.5) {
		color *= outputAlpha;
	}
	fragmentColor = vec4(color, outputAlpha);
}
`;

// 바깥선 갈래의 바깥선 셰이더 글. (켠 갈래만 OUTLINE_VERTEX_BODY 와 OUTLINE_FRAGMENT_SHADER 의 닻 글을 바꿔 넣는다, 끈 바깥선은 글이 그대로다, insertOutlineFeatures)
// - { feature, anchor, text } 의 차례대로 바꾼다. (몸의 더하는 갈래와 같은 꼴, 러스트 판 표와 같은 차례)
//   outlineBlock 은 갈래가 하나라도 켜지면 블록에 칸 셋을 더한다. outlineSurfaceUv 는 색 텍스처나 바탕색 섞기가, outlineLineColor 는 그 둘이 켜지면 같이 들어간다.
// - 블록에 더하는 칸: outlineSettings (x 꼭짓점 깊이 밀기 배, y 바탕색 섞기 몫, z 섞기 꼴 0 곱하기 1 바꾸기, w 바탕색 배), outlineUvTransform (몸의 uvTransform), outlineBaseTint (그리기 틴트 rgb, w tintAmount, 0 보다 작으면 곱하기)
// - outlineVertexDepth 꼭짓점 깊이 밀기: 껍데기 점마다의 깊이 밀기(vertexMaterial 의 x, MeshBuilder 의 outlineDepthData) x outlineSettings.x 를 outlineOffsetZ 에 더해 카메라에서 먼 쪽으로 민다.
//   안쪽 선이 몸 뒤로 묻혀 바깥 윤곽만 남는다. CEDEC 2024 (https://game.watch.impress.co.jp/docs/kikaku/1617901.html) "アウトライン用の頂点を奥にずらすことで、一番外側の輪郭だけが残って見える"
//   lilToon Z Bias (https://lilxyzw.github.io/lilToon/ja_JP/outline/outline.html)
// - outlineWidthTexture 굵기 텍스처: 정점 셰이더가 textureLod 로 R 을 읽어 굵기 배에 곱한다. (0 이면 그 점의 선이 없다)
//   유니티 툰 셰이더 Outline Width Map (https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/Outline.html) "Outline Width Map" 그레이스케일
// - outlineColorTexture 색 텍스처, outlineBaseColor 바탕색 섞기: 선형 색 공간은 선형 값, 감마 색 공간은 sRGB 값으로 셈한다. (몸의 바탕색과 같은 공간)
//   바탕 = 껍데기 점의 꼭짓점 색 x 인스턴스 틴트 x 바탕색 텍스처, 그리기 틴트는 몸처럼 곱하거나(tintAmount 없음) 섞는다.
//   곱하기는 선 색 x mix(1, 바탕, 몫), 바꾸기는 mix(선 색, 바탕 x 배, 몫)이다. 색 텍스처는 그 뒤 rgb 를 곱한다. 해 빛색 곱은 그대로다.
//   유니티 툰 셰이더 (위 주소) "Outline color can be set directly or blended with the character's base colors.", lilToon (위 주소) "テクスチャから色を取得することで色トレスのような表現もできます"
const TOON_OUTLINE_BLOCK_FIELDS_GLSL = "\tfloat premultipliedOutput;\n\t// 바깥선 갈래 칸. (x 꼭짓점 깊이 밀기 배, y 바탕색 섞기 몫, z 섞기 꼴 0 곱하기 1 바꾸기, w 바탕색 배)\n\tvec4 outlineSettings;\n\t// 텍스처 좌표 옮김. (몸의 uvTransform)\n\tvec4 outlineUvTransform;\n\t// 그리기 틴트. (rgb sRGB, w tintAmount, 0 보다 작으면 곱하기)\n\tvec4 outlineBaseTint;\n};\n";
// - dissolve 디졸브: 몸과 같은 디졸브 값(toondissolve.js)으로 녹은 자리의 선을 버리고, 비치는 그리기는 선의 불투명도에 남김을 곱한다.
// - uvMotion 텍스처 좌표의 움직임: 굵기 텍스처는 정점 셰이더가, 색과 바탕 텍스처는 조각 셰이더가 몸과 같은 움직임을 건 좌표로 읽는다. (toonuvmotion.js, outlineWidthUvMotion, outlineSurfaceUvMotion 들은 켠 텍스처에 맞춰 insertOutlineFeatures 가 고른다)
const TOON_DISSOLVE_MAIN_ANCHOR = "void main() {\n\tToonVertex vertex = readVertex();\n"; // 네 정점 셰이더(몸, 바깥선, 그림자 깊이, 알파 시험 그림자 깊이)의 main 첫 줄.
export const TOON_DISSOLVE_VERTEX_GLSL = {
	feature: "dissolve",
	anchor: TOON_DISSOLVE_MAIN_ANCHOR,
	text: DISSOLVE_VERTEX_HEAD_GLSL + TOON_DISSOLVE_MAIN_ANCHOR + DISSOLVE_VERTEX_BODY_GLSL,
};
const TOON_OUTLINE_VERTEX_GLSL_TABLE = [
	{
		feature: "outlineBlock",
		anchor: "\tfloat premultipliedOutput;\n};\n",
		text: TOON_OUTLINE_BLOCK_FIELDS_GLSL,
	},
	{
		feature: "outlineWidthTexture",
		anchor: "out float outlineTint;\n",
		text: "out float outlineTint;\n// 바깥선 굵기 텍스처. (R 을 굵기 배에 곱한다)\nuniform sampler2D outlineWidthTexture;\n",
	},
	{
		feature: "outlineSurfaceUv",
		anchor: "out float outlineTint;\n",
		text: "out float outlineTint;\n// 껍데기 점의 텍스처 좌표. (outlineUvTransform 을 건 것)\nout vec2 outlineUv;\n",
	},
	{
		feature: "outlineBaseColor",
		anchor: "out float outlineTint;\n",
		text: "out float outlineTint;\n// 껍데기 점의 꼭짓점 색과 인스턴스 틴트. (sRGB)\nout vec3 outlineSurfaceColor;\nout vec3 outlineSurfaceTint;\n",
	},
	{
		feature: "outlineWidthTexture",
		anchor: "\tvec3 position = basePosition + offset * scale;\n",
		text: "\tscale *= textureLod(outlineWidthTexture, vertex.uv * outlineUvTransform.zw + outlineUvTransform.xy, 0.0).r;\n\tvec3 position = basePosition + offset * scale;\n",
	},
	{
		feature: "outlineSurfaceUv",
		anchor: "\toutlineTint = vertex.tint.a;\n",
		text: "\toutlineTint = vertex.tint.a;\n\toutlineUv = vertex.uv * outlineUvTransform.zw + outlineUvTransform.xy;\n",
	},
	{
		feature: "outlineBaseColor",
		anchor: "\toutlineTint = vertex.tint.a;\n",
		text: "\toutlineTint = vertex.tint.a;\n\toutlineSurfaceColor = vertex.color;\n\toutlineSurfaceTint = vertex.tint.rgb;\n",
	},
	{
		feature: "outlineVertexDepth",
		anchor: "\tgl_Position = viewProjectionMatrix * vec4(position + awayFromCamera * outlineOffsetZ, 1.0);\n",
		text: "\tgl_Position = viewProjectionMatrix * vec4(position + awayFromCamera * (outlineOffsetZ + vertex.material.x * outlineSettings.x), 1.0);\n",
	},
	TOON_DISSOLVE_VERTEX_GLSL,
	{
		feature: "outlineWidthUvMotion",
		anchor: "out float outlineTint;\n",
		text: "out float outlineTint;\n" + UV_MOTION_VERTEX_GLSL,
	},
	{
		feature: "outlineWidthUvMotion",
		anchor: "textureLod(outlineWidthTexture, vertex.uv * outlineUvTransform.zw + outlineUvTransform.xy, 0.0)",
		text: "textureLod(outlineWidthTexture, applyUvMotion(vertex.uv * outlineUvTransform.zw, outlineUvTransform.xy), 0.0)",
	},
	{
		feature: "outlineSurfaceUvMotion",
		anchor: "\toutlineUv = vertex.uv * outlineUvTransform.zw + outlineUvTransform.xy;\n",
		text: "\toutlineUv = vertex.uv * outlineUvTransform.zw;\n",
	},
];
const TOON_OUTLINE_FRAGMENT_GLSL_TABLE = [
	{
		feature: "outlineBlock",
		anchor: "\tfloat premultipliedOutput;\n};\n",
		text: TOON_OUTLINE_BLOCK_FIELDS_GLSL,
	},
	{
		feature: "outlineSurfaceUv",
		anchor: "in float outlineTint;\n",
		text: "in float outlineTint;\nin vec2 outlineUv;\n",
	},
	{
		feature: "outlineBaseColor",
		anchor: "in float outlineTint;\n",
		text: "in float outlineTint;\nin vec3 outlineSurfaceColor;\nin vec3 outlineSurfaceTint;\n",
	},
	{
		feature: "outlineColorTexture",
		anchor: "out vec4 fragmentColor;\n",
		text: "out vec4 fragmentColor;\n// 바깥선 색 텍스처. (색 자료, rgb 를 선 색에 곱한다)\nuniform sampler2D outlineColorTexture;\n",
	},
	{
		feature: "outlineBaseColor",
		anchor: "out vec4 fragmentColor;\n",
		text: "out vec4 fragmentColor;\n// 몸의 바탕색 텍스처. (몸과 같은 유닛, 주지 않은 그리기는 흰 텍스처)\nuniform sampler2D baseColorTexture;\n",
	},
	{
		feature: "outlineLineColor",
		anchor: "void main() {\n",
		text: "#ifdef VANILLA_COLOR_SPACE_LINEAR\nvec3 toSrgb(vec3 color) {\n\tvec3 value = clamp(color, 0.0, 1.0);\n\treturn mix(value * 12.92, 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), value));\n}\n#endif\n// 선 색 읽기. (선형 색 공간은 선형 값, 감마 색 공간은 sRGB 값)\nvec3 readOutlineLineColor() {\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\tvec3 lineColor = toLinear(outlineColor.rgb);\n#else\n\tvec3 lineColor = outlineColor.rgb;\n#endif\n\treturn lineColor;\n}\nvoid main() {\n",
	},
	{
		feature: "outlineBaseColor",
		anchor: "\treturn lineColor;\n",
		text: "\tvec3 baseTexel = texture(baseColorTexture, outlineUv).rgb;\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\tvec3 baseColor = toLinear(outlineSurfaceColor) * toLinear(outlineSurfaceTint) * baseTexel;\n\tvec3 baseTint = toLinear(outlineBaseTint.rgb);\n#else\n\tvec3 baseColor = outlineSurfaceColor * outlineSurfaceTint * baseTexel;\n\tvec3 baseTint = outlineBaseTint.rgb;\n#endif\n\tbaseColor = outlineBaseTint.w < 0.0 ? baseColor * baseTint : mix(baseColor, baseTint, outlineBaseTint.w);\n\tlineColor = outlineSettings.z > 0.5 ? mix(lineColor, baseColor * outlineSettings.w, outlineSettings.y) : lineColor * mix(vec3(1.0), baseColor, outlineSettings.y);\n\treturn lineColor;\n",
	},
	{
		feature: "outlineColorTexture",
		anchor: "\treturn lineColor;\n",
		text: "\tlineColor *= texture(outlineColorTexture, outlineUv).rgb;\n\treturn lineColor;\n",
	},
	{
		feature: "outlineLineColor",
		anchor: "#ifdef VANILLA_COLOR_SPACE_LINEAR\n\tvec3 color = (hdrOutput > 0.5 ? toLinear(outlineColor.rgb) : outlineColor.rgb) * outlineLightColor;\n#else\n\tvec3 color = (hdrOutput > 0.5 ? pow(outlineColor.rgb, vec3(2.2)) : outlineColor.rgb) * outlineLightColor;\n#endif\n",
		text: "\tvec3 lineColor = readOutlineLineColor();\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\tvec3 color = (hdrOutput > 0.5 ? lineColor : toSrgb(lineColor)) * outlineLightColor;\n#else\n\tvec3 color = (hdrOutput > 0.5 ? pow(lineColor, vec3(2.2)) : lineColor) * outlineLightColor;\n#endif\n",
	},
	{
		feature: "dissolve",
		anchor: "void main() {\n",
		text: DISSOLVE_SAMPLER_GLSL + DISSOLVE_FRAGMENT_GLSL + "void main() {\n\t// 디졸브: 몸이 녹은 자리의 선을 버린다. (비치는 그리기는 남김을 선의 불투명도에 곱한다)\n\tfloat dissolveOpacity = applyDissolve(readDissolveValue());\n",
	},
	{
		feature: "dissolve",
		anchor: "\tfloat outputAlpha = outlineColor.a * alpha * outlineTint;\n",
		text: "\tfloat outputAlpha = outlineColor.a * alpha * outlineTint * dissolveOpacity;\n",
	},
	{
		feature: "outlineSurfaceUvMotion",
		anchor: "in vec2 outlineUv;\n",
		text: "in vec2 outlineUv;\n" + UV_MOTION_GLSL,
	},
	{
		feature: "outlineSurfaceUvMotion",
		anchor: "vec3 readOutlineLineColor() {\n",
		text: "vec3 readOutlineLineColor() {\n\tvec2 movedOutlineUv = applyUvMotion(outlineUv, outlineUvTransform.xy);\n",
	},
	{
		feature: "outlineBaseUvMotion",
		anchor: "texture(baseColorTexture, outlineUv)",
		text: "texture(baseColorTexture, movedOutlineUv)",
	},
	{
		feature: "outlineColorUvMotion",
		anchor: "texture(outlineColorTexture, outlineUv)",
		text: "texture(outlineColorTexture, movedOutlineUv)",
	},
];

// 그림자 깊이를 그리는 셰이더.
export const DEPTH_VERTEX_BODY = `void main() {
	ToonVertex vertex = readVertex();
	applyVertex(vertex);
	gl_Position = viewProjectionMatrix * vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);
}
`;
export const DEPTH_FRAGMENT_SHADER = `#version 300 es
precision highp float;
void main() {
}
`;

// 알파 시험(alphaCutoff > 0) 그리기의 그림자 깊이 셰이더. (유니티 URP ShadowCaster 의 _ALPHATEST_ON 변형 꼴, 렌더러가 그런 그리기를 처음 만날 때 짓는다)
// - 몸 조각 셰이더의 readSurface 와 같은 불투명도(alpha x 틴트 알파 x 정점과 인스턴스 틴트 알파 x 바탕 텍스처 알파, 상자 투영이면 상자 UV)를 alphaCutoff 로 버린다.
// - 머티리얼 표면 조각(applySurface)이 바꾼 알파는 들지 않는다. (조각은 몸의 표면 구조 전부를 읽어 그림자 깊이에서 돌리지 않는다)
const DEPTH_ALPHA_TEST_VERTEX_BODY = `out vec3 localPosition;
out vec2 surfaceUv;
out float surfaceTintAlpha;
void main() {
	ToonVertex vertex = readVertex();
	applyVertex(vertex);
	localPosition = vertex.localPosition;
	surfaceUv = vertex.uv;
	surfaceTintAlpha = vertex.tint.a;
	gl_Position = viewProjectionMatrix * vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);
}
`;
const DEPTH_ALPHA_TEST_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 localPosition;
in vec2 surfaceUv;
in float surfaceTintAlpha;
${MATERIAL_BLOCK_CHUNK}uniform sampler2D baseColorTexture;
void main() {
	float opacity = alpha * tintColor.a * surfaceTintAlpha;
	if (textureEnabled.x > 0.5) {
		vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
		if (normalSettings.z > 0.0) {
			vec3 localFace = abs(cross(dFdx(localPosition), dFdy(localPosition)));
			localFace += vec3(0.002, 0.001, 0.0) * (localFace.x + localFace.y + localFace.z);
			vec2 boxUv = localFace.x >= localFace.y && localFace.x >= localFace.z ? localPosition.zy : (localFace.y >= localFace.z ? localPosition.xz : localPosition.xy);
			uv = boxUv * normalSettings.z * uvTransform.zw + uvTransform.xy;
		}
		opacity *= texture(baseColorTexture, uv).a;
	}
	if (opacity < alphaCutoff) {
		discard;
	}
}
`;

// 그림자 깊이 갈래의 셰이더 글. (켠 갈래만 그림자 깊이와 알파 시험 그림자 깊이의 정점, 조각 셰이더에 넣는다, 끈 깊이는 글이 그대로다)
// - dissolve 디졸브: 몸과 같은 디졸브 값(toondissolve.js)으로 녹은 자리를 버려 그림자도 같이 녹는다. (알파 시험과 같이 켜면 둘 가운데 하나라도 걸린 화소를 버린다)
// - uvMotion 텍스처 좌표의 움직임: 알파 시험이 몸과 같은 자리의 바탕 텍스처를 읽는다. (toonuvmotion.js, 알파 시험이 없는 그림자 깊이는 텍스처를 읽지 않아 글이 그대로다)
// 가짜 그림자의 셰이더 글. (그림자 깊이와 알파 시험 그림자 깊이의 정점, 조각 셰이더에 넣어 짓는다, 그림자 깊이의 글은 그대로다, composeDepthOverlaySources)
// - 정점은 월드 자리를 fakeShadowShift 만큼 옮기고, 조각은 버리지 않은 화소에 fakeShadowColor 를 낸다. (섞기가 바탕색에 곱한다)
//   모프, 뼈대, 머티리얼 정점 조각, 디졸브, 알파 시험, LOD 교차 페이드 디더는 그림자 깊이와 같은 글이라 같은 자리에서 움직이고 버린다.
// - lilToon FakeShadow (https://lilxyzw.github.io/lilToon/ja_JP/advanced/fakeshadow.html) "メッシュをライトの反対方向にずらして表示することで擬似的な影を生成"
const FAKE_SHADOW_POSITION_ANCHOR = "\tgl_Position = viewProjectionMatrix * vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);\n";
const FAKE_SHADOW_POSITION_GLSL = "\t// 해가 나아가는 쪽으로 민 자리.\n\tvec4 fakeShadowPosition = vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);\n\tfakeShadowPosition.xyz += fakeShadowShift;\n\tgl_Position = viewProjectionMatrix * fakeShadowPosition;\n";
const FAKE_SHADOW_FRAGMENT_ANCHOR = "precision highp float;\n";
const FAKE_SHADOW_FRAGMENT_HEAD_GLSL = `precision highp float;
${FRAME_BLOCK_CHUNK}uniform vec3 fakeShadowColor;
out vec4 fragmentColor;
#ifdef VANILLA_COLOR_SPACE_LINEAR
vec3 toLinear(vec3 color) {
	vec3 value = max(color, vec3(0.0));
	return mix(value / 12.92, pow((value + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), value));
}
#endif
`;
const FAKE_SHADOW_FRAGMENT_END_GLSL = `	// 바탕색에 곱할 색. (선형 색을 담는 판이면 선형으로)
#ifdef VANILLA_COLOR_SPACE_LINEAR
	fragmentColor = vec4(hdrOutput > 0.5 ? toLinear(fakeShadowColor) : fakeShadowColor, 1.0);
#else
	fragmentColor = vec4(hdrOutput > 0.5 ? pow(fakeShadowColor, vec3(2.2)) : fakeShadowColor, 1.0);
#endif
}
`;

// 화면 공간 앞머리 그림자의 셰이더 글. (받는 모형을 한 번 더 그린다, 가짜 그림자처럼 그림자 깊이와 알파 시험 그림자 깊이의 글에 넣어 짓는다, composeDepthOverlaySources)
// - 정점은 몸과 같은 차례로 곱한다. (몸이 쓴 깊이와 LEQUAL 로 견준다, 셰이더가 달라 끝자리가 다를 수 있어 그릴 때 깊이를 조금 당긴다)
// - 조각은 이 화소에서 그림자가 밀리는 쪽의 반대로 간 자리의 머리카락 깊이를 다섯 번 견준다. 머리카락이 이 면보다 앞이면 그늘이다. 하드웨어 비교 거르기로 읽어 한 화소 안에서도 부드럽다.
//   다섯 탭은 가운데와, 퍼짐 거리에서 (1, 0.5) 를 90 도씩 돌린 넷이다. 가로로도 세로로도 다섯 자리에 고르게 놓여 가장자리가 다섯 단으로 옅어진다.
const HAIR_SHADOW_POSITION_GLSL = "\t// 몸과 같은 차례로 곱한 자리.\n\tvec4 hairShadowPosition = vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);\n\tgl_Position = viewProjectionMatrix * hairShadowPosition;\n";
const HAIR_SHADOW_FRAGMENT_HEAD_GLSL = FAKE_SHADOW_FRAGMENT_HEAD_GLSL.replace("precision highp float;\n", "precision highp float;\nprecision highp sampler2DShadow;\n").replace("uniform vec3 fakeShadowColor;\n", `uniform vec3 hairShadowColor;
uniform vec4 hairShadowRect;
uniform vec3 hairShadowOffset;
uniform sampler2DShadow hairDepthTexture;
`);
const HAIR_SHADOW_FRAGMENT_END_GLSL = `	// 그림자가 밀리기 앞의 자리에서 머리카락이 이 면보다 앞인 몫.
	vec2 hairPixel = gl_FragCoord.xy - hairShadowRect.xy - hairShadowOffset.xy;
	vec2 tap = vec2(1.0, 0.5) * hairShadowOffset.z;
	float lit = textureLod(hairDepthTexture, vec3(hairPixel * hairShadowRect.zw, gl_FragCoord.z), 0.0);
	for (int index = 0; index < 4; ++index) {
		lit += textureLod(hairDepthTexture, vec3((hairPixel + tap) * hairShadowRect.zw, gl_FragCoord.z), 0.0);
		tap = vec2(-tap.y, tap.x);
	}
	// 바탕색에 곱할 색. (선형 색을 담는 판이면 선형으로)
#ifdef VANILLA_COLOR_SPACE_LINEAR
	vec3 shadowColor = hdrOutput > 0.5 ? toLinear(hairShadowColor) : hairShadowColor;
#else
	vec3 shadowColor = hdrOutput > 0.5 ? pow(hairShadowColor, vec3(2.2)) : hairShadowColor;
#endif
	fragmentColor = vec4(mix(shadowColor, vec3(1.0), lit * 0.2), 1.0);
}
`;

const TOON_DEPTH_VERTEX_GLSL_TABLE = [TOON_DISSOLVE_VERTEX_GLSL];
const TOON_DEPTH_FRAGMENT_GLSL_TABLE = [
	{
		feature: "dissolve",
		anchor: "void main() {\n",
		text: DISSOLVE_SAMPLER_GLSL + DISSOLVE_FRAGMENT_GLSL + "void main() {\n\tapplyDissolve(readDissolveValue());\n",
	},
	{
		feature: "uvMotion",
		anchor: "uniform sampler2D baseColorTexture;\n",
		text: "uniform sampler2D baseColorTexture;\n" + UV_MOTION_GLSL,
	},
	{
		feature: "uvMotion",
		anchor: "\t\tvec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;\n",
		text: "\t\tvec2 uv = applyUvMotion(surfaceUv * uvTransform.zw, uvTransform.xy);\n",
	},
];

// LOD 교차 페이드 디더. (TOON_DRAW_FEATURE_LOD_FADE 프로그램 칸의 조각 셰이더 넷이 main 의 맨 끝에서 부른다, LodGroup 머리말)
// - 화면 화소의 4x4 순서 디더(바이어 행렬) 문턱 (번호 + 0.5) / 16 을 그리기마다의 lodFade 와 견주어 버린다.
//   lodFade 가 0 이상이면 문턱이 lodFade 이상인 화소를, 음수면 문턱이 -lodFade 보다 작은 화소를 버린다. x 와 -x 는 서로 엇갈린 화소를 남긴다. (유니티 unity_LODFade.x 꼴)
// - 바이어 번호: a = x ^ y 일 때 ((a & 1) << 3) | ((y & 1) << 2) | (a & 2) | ((y >> 1) & 1). (행 y 의 0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5, gl_FragCoord 의 정수 자리를 4 로 나눈 나머지)
const TOON_LOD_FADE_GLSL = `uniform highp float lodFade;
void applyLodFade() {
	ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
	int crossed = cell.x ^ cell.y;
	int ditherIndex = ((crossed & 1) << 3) | ((cell.y & 1) << 2) | (crossed & 2) | ((cell.y >> 1) & 1);
	float threshold = (float(ditherIndex) + 0.5) / 16.0;
	// 조건을 유니폼으로 가르지 않는다. (그 안의 버리기 문을 빠뜨리는 드라이버가 있다, 갤럭시 폴드3 의 Adreno 660)
	bool isAppearing = lodFade >= 0.0;
	if ((isAppearing && threshold >= lodFade) || (!isAppearing && threshold < -lodFade)) {
		discard;
	}
}
`;
const TOON_LOD_FADE_MAIN_TEXT = "\nvoid main() {\n"; // 디더를 넣을 자리. (조각 셰이더의 마지막 main)

//==============================================================================
// 조각 셰이더에 LOD 교차 페이드 디더 넣기. (마지막 main 을 함수로 감싸고, 새 main 이 그것을 부른 뒤 applyLodFade 를 부른다)
// - 버리기는 main 의 맨 끝에서 한다. (텍스처를 읽기 전에 버리면 옆 화소의 미분이 틀어져 먼 밉이 읽히고, 알파 시험 그림의 화소가 빠진다) 먼저 끝나는 길이 있어도 되게 본문을 함수로 감싼다.
//==============================================================================
/**
 * @param { string } fragmentShader - 조각 셰이더 소스.
 * @returns { string } 디더를 넣은 소스.
 */
export function insertLodFadeDither(fragmentShader) {
	const mainIndex = fragmentShader.lastIndexOf(TOON_LOD_FADE_MAIN_TEXT);
	if (mainIndex < 0) {
		throw new System.Error("toon fragment shader has no main for the LOD fade dither");
	}
	const bodyIndex = mainIndex + TOON_LOD_FADE_MAIN_TEXT.length;
	return fragmentShader.slice(0, mainIndex + 1) + "void drawLodPixel() {\n" + fragmentShader.slice(bodyIndex) + "\n" + TOON_LOD_FADE_GLSL + "void main() {\n\tdrawLodPixel();\n\tapplyLodFade();\n}\n";
}

//==============================================================================
// 조각 셰이더에 인스턴스마다의 교차 페이드 디더 넣기. (LOD 교차 페이드와 같은 디더, 값만 정점 셰이더가 인스턴스마다 준다, insertInstanceMatrix)
// - 꼴에 행렬 조각이 없으면 글이 그대로다. LOD 페이드와 이름이 달라 둘을 같이 넣어도 된다.
// - 버리기는 main 의 맨 끝에서 한다. (텍스처를 읽기 전에 버리면 옆 화소의 미분이 틀어져 먼 밉이 읽히고, 알파 시험 그림의 화소가 빠진다) 먼저 끝나는 길이 있어도 되게 본문을 함수로 감싼다.
//==============================================================================
/**
 * @param { string } fragmentShader - 조각 셰이더 소스.
 * @param { InstanceLayout3D | null } instanceLayout - 인스턴스 꼴.
 * @returns { string } 디더를 넣은 소스.
 * @private
 */
export function insertInstanceFade(fragmentShader, instanceLayout) {
	if (instanceLayout === null || instanceLayout.getMatrixChunk() === "") {
		return fragmentShader;
	}
	const mainIndex = fragmentShader.lastIndexOf(TOON_LOD_FADE_MAIN_TEXT);
	if (mainIndex < 0) {
		throw new System.Error("fragment shader has no main for the instance fade dither");
	}
	const bodyIndex = mainIndex + TOON_LOD_FADE_MAIN_TEXT.length;
	const fadeChunk = TOON_LOD_FADE_GLSL.replace("uniform highp float lodFade;", "flat in highp float instanceFade;").replaceAll("lodFade", "instanceFade").replace("applyLodFade", "applyInstanceFade");
	return fragmentShader.slice(0, mainIndex + 1) + "void drawInstancePixel() {\n" + fragmentShader.slice(bodyIndex) + "\n" + fadeChunk + "void main() {\n\tdrawInstancePixel();\n\tapplyInstanceFade();\n}\n";
}

// 더하는 갈래의 몸 조각 셰이더 글. (켠 갈래만 SOLID_FRAGMENT_BODY 의 닻 글을 바꿔 넣는다, 끈 몸은 글이 그대로라 셈이 늘지 않는다, insertAddedFeatures)
// - { feature, anchor, text } 의 차례대로 바꾼다. 한 갈래가 여러 닻을 바꿀 수 있고, 닻 글은 바꿀 때 본문에 하나뿐이어야 한다. (러스트 판 표와 같은 차례)
// - shadeGrade 그늘 경계 옮김 텍스처: 마스크 텍스처를 한 번 읽어 RGB 는 그대로 쓰고 A 를 (A x 2 - 1) x shadeGradeStrength 로 빛을 받는 몫(shadeOffset)에 더한다.
//   0.5 는 그대로, 밝을수록 빛 쪽, 어두울수록 그늘 쪽으로 경계가 옮는다. 해, 채움 빛, 점광이 모두 받는 몫이다. (마스크 갈래 안이라 마스크를 덜면 같이 빠진다)
//   유니티 툰 셰이더 Shading Grade Map, Shading Position Map (https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/Basic.html)
//   "Specifies the position of fixed shadows that fall in 1st shade color areas in UV coordinates."
//   lilToon AO マップ (https://lilxyzw.github.io/lilToon/ja_JP/color/shadow.html) "暗い部分ほど影が出やすくなります"
//   언리얼 툰 프로필 diffuse_ramp_offset_texture (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct) "It is recommended for it to be grey scale level in [0, 1], internally remapped to [-1, 1] for positive and negative offset. A distance field is recommended."
// - maximumBrightness 밝기 천장: 확산 몫을 바탕색 x maximumBrightness 위로 올리지 않는다. (채널마다, 바닥 minimumBrightness 뒤라 clamp(빛, 바닥, 천장) 과 같다, 하이라이트, 림, 빛남은 위에 그대로 더한다)
//   lilToon 明るさの上限 (https://lilxyzw.github.io/lilToon/ja_JP/base/lighting.html) "ライティングで明るくなる限度です。白飛びを防ぎます。", 셈 "RGB = clamp(RGB, _LightMinLimit, _LightMaxLimit);"
// - vertexShade 꼭짓점 그늘: 꼭짓점 무늬 칸(vertexDetail)의 고른 채널로 그늘 문턱을 옮기고(채널 x 2 - 1 에 배를 곱해 빛을 받는 몫에 더함, 해, 채움 빛, 점광 모두)
//   해의 확산 세기를 줄인다. (k = mix(1, 채널, 세기), 해를 받는 몫(그림자를 곱하기 전) c 를 mix(1, c, k) 로, k 가 0 이면 늘 밝음) 값은 기본 블록 유니폼 vertexShadeSettings 하나다.
//   길티기어 Xrd (GDC 2015, https://gdcvault.com/play/1022031/) 19 쪽 "We used a channel from the Vertex Colors as an offset on the Threshold."
//   붕괴3rd (https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd) 26 쪽 "Vertex color Mask control diffuse intensity", "Facial shading tweak", "Reduce diffuse shading"
// - sunOverride 해 방향 덮기: 해의 toSun(확산, 하이라이트, 머리카락 하이라이트, 림 그늘, 얼굴 그림자 맵)을 렌더러가 그리기마다 셈해 올린 월드 방향 sunDirectionOverride 로 바꾼다. (그림자 맵은 진짜 해 그대로)
//   길티기어 Xrd (위 주소) 20 쪽 "Each character has his or her own dedicated light vector"
//   유니티 툰 셰이더 _Is_BLD 내장 빛 방향 (https://github.com/Unity-Technologies/com.unity.toonshader/blob/7b14526/com.unity.toonshader/Runtime/Shaders/UnityToon.shader)
//   lilToon ライト方向のオーバーライド, オブジェクトの向きに追従 (https://lilxyzw.github.io/lilToon/ja_JP/base/lighting.html)
//   명조 (https://www.unrealengine.com/en-US/developer-interviews/exploring-the-post-apocalyptic-charm-of-asg-open-worlds-in-wuthering-waves) "we set up an independent character lighting pipeline."
// - matcapTransform 매트캡 꼴: 흐림(밉 단계), UV 배와 돌림, 카메라 기울임 고정, 마스크 반전. 값은 그리기 유니폼 matcapShape, matcapOptions 다.
//   matcapNormalTexture 매트캡 전용 노멀 맵: 모형 노멀에 그 맵의 노멀을 얹어 매트캡만 그 노멀로 읽는다. (UV 옮김과 xy 배는 그리기 유니폼 matcapNormalUvTransform, matcapNormalScale)
//   유니티 툰 셰이더 MatCap (https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/MatCap.html) "Blur MatCap Map using the Mip Map feature.", "Rotating UV of MatCap Map.",
//   "Stabilize Camera rolling when capturing materials with camera.", "When enabled, inverts MatCap Mask Texture colors.", "When enabled, uses a dedicated normal map for MatCap."
// - rimShade 림 그늘: 프레넬 pow(1 - N.V, fresnelPower) 를 border, feather 로 가른 값 x 세기 x 림 마스크만큼 확산을 림 그늘 색으로 곱한다. (노멀은 모형 노멀과 표면 노멀을 normalStrength 로 섞음) 값은 빛 유니폼 rimShadeColor, rimShadeShape 다.
//   lilToon RimShade (https://lilxyzw.github.io/lilToon/ja_JP/color/rimshade.html) "挙動としてはリムライトがそのまま影として動作するようになったもの"
// - backlight 역광: 해가 뒤에 있을 때 가장자리에 드는 빛을 림에 더한다. 범위 값 mix(dot(N, -T) x 0.5 + 0.5, 1 - N.V, viewInfluence) 를 border, feather 로 가르고, mix(1, 뒤 몫 dot(-T, V), directivity),
//   그림자 받기, 뒷면 끄기를 곱한다. (T 는 해 쪽, V 는 카메라 쪽, 문서에 셈이 없어 칸 이름과 뜻으로 지은 셈이다) 값은 빛 유니폼 backlightColor, backlightShape, backlightOptions 다.
//   lilToon 逆光ライト (https://lilxyzw.github.io/lilToon/ja_JP/reflections/backlight.html) "光が後ろから当たった状態（逆光）で特に効果が出るようになっています。"
// - hatching 해칭: 해를 받는 몫 s(그림자, 얼굴 그림자 맵, 꼭짓점 그늘 뒤, 램프 앞)를 무늬 텍스처의 분포 곡선 p(s) 와 세기로 섞어 해의 램프 좌표로 쓴다. (채움 빛과 점광은 그대로)
//   p(s) 는 s 가 1 이상이면 1, 분포 곡선의 네 자리 Lr, Lg, Lb, La 에서 R, G, B, A 이고 사이는 선형으로 섞으며 La 아래는 A 다. 무늬는 메인 UV(상자 투영이면 상자 UV) x hatchingScale 로 읽는다.
//   값은 그리기 유니폼 hatchingLevels, hatchingSettings 다.
//   언리얼 툰 프로필 shadow_hatching_pattern_texture (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct)
//   "R applied first close onto the lit front surface and progressively G, B and A channels lerped when away from the lit front surface as the shadow/transmittance gets darker.",
//   shadow_hatching_pattern_distribution_ramp "1.0 maps to white, 0.75 to R, 0.5 to G, 0.25 to B, 0.0 to A", shadow_hatching_pattern_size "The multiplier applied on UVs before sampling."
// - parallax 시차: 모형 노멀의 화면 미분 접선 틀 F 로 시선 V 를 접선 공간 t = transpose(F) x V 로 옮겨 메인 UV 에 t.xy x (높이 - 기준 높이) x 배를 더한다. (높이는 1 이나 컨트롤 텍스처 B)
//   기울인 시선에서 튀지 않게 t.z 로 나누지 않는다. 두 원문에 식이 없어 지은 셈이다. 바탕색, 빛남, 노멀 맵, 마스크, 그늘 색, 컨트롤 텍스처, 해칭이 옮긴 UV 를 읽고 데칼은 제 UV 다. 값은 그리기 유니폼 parallaxSettings 다.
//   붕괴3rd (https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd) 28 쪽 "Eye Refraction", "Texture UV offset based on View dir"
//   lilToon 視差マップ (https://lilxyzw.github.io/lilToon/ja_JP/advanced/parallax.html) "視線方向に応じてUVをずらすことで擬似的に立体感を出す"
// - emissionAnimation 빛남 애니메이션: 시간 t 는 프레임 블록의 frameTime 이고 왕복이면 τ = 1 - |fract(t x 0.5) x 2 - 1|, 아니면 τ = t 다. 빛남 텍스처 UV 는 가운데(0.5, 0.5) 둘레로 τ x 돌림 속도만큼 돌리고 τ x 흐름을 더한다.
//   빛남 색에 mix(1, 시간 색, 0.5 + 0.5 sin(t x 속도)) 와 mix(1, 시점 색, (1 - clamp(N.V, 0, 1)) x 몫) 을 곱한다. (N 은 노멀 맵 앞의 모형 노멀, 바탕색 UV 는 그대로)
//   왕복과 시점 색 바꿈은 문서에 식이 없어 칸 이름과 뜻으로 지은 셈이다. 값은 그리기 유니폼 emissionAnimation, emissionColorShift, emissionViewShift 다.
//   유니티 툰 셰이더 Emission (https://docs.unity3d.com/Packages/com.unity.toonshader@0.16/manual/Emission.html) "When enabled, the UV and color of the Emission Map animate.", "Emissive color shifts consistent with view angle."
// - dissolve 디졸브: 디졸브 값이 진행보다 작은 자리를 버리고(비치는 그리기는 불투명도에 남김을 곱함), 경계 폭 안의 바탕색을 디졸브 색 쪽으로 섞고 빛남에 디졸브 색 x 경계 빛남을 더한다. (셈은 toondissolve.js)
//   알파 시험은 디졸브를 곱하기 앞의 불투명도로 본다. (둘은 서로 닿지 않는다) 바탕색 섞기는 틴트 뒤라 경계 색은 틴트가 물들이지 않는다. 값은 그리기 유니폼 여섯(DISSOLVE_UNIFORM_NAMES)이다.
//   lilToon Dissolve (https://lilxyzw.github.io/lilToon/ja_JP/advanced/dissolve.html) "出現・退場アニメーションや変身エフェクト、部分的に溶ける表現"
// - surfaceCoverage 면과 알파: 뒷면의 노멀을 보이는 쪽으로 뒤집고(LitMaterial 의 readSurface 와 같다, 본문의 normalize(worldNormal) 을 모두 바꾼다, composeToonProgramSources),
//   textureAlphaIgnored 가 1 이면 바탕 텍스처의 알파를 불투명도에 곱하지 않는다. (LitMaterial 의 opaqueAlpha 와 같다)
//   glTF 2.0 #double-sided "the back-face MUST have its normals reversed before the lighting equation is evaluated.", #alpha-coverage "OPAQUE - The rendered output is fully opaque and any alpha value is ignored."
// - uvMotion 텍스처 좌표의 움직임: 바탕 UV 에 돌림과 마스크를 건 옮김을 건다. (셈은 toonuvmotion.js) 바탕 UV 를 읽는 텍스처(바탕색, 빛남, 노멀 맵, 마스크, 그늘 색, 컨트롤, 해칭)가 같이 움직인다.
// - rimLift 림 들기: 림의 거듭제곱에 드는 1 - N.V 에 값을 더한다. (0 ~ 1 로 자름) 값은 빛 유니폼 rimLift 다.
//   VRMC_materials_mtoon (https://github.com/vrm-c/vrm-specification/tree/master/specification/VRMC_materials_mtoon-1.0) "parametricRimLiftFactor"
const TOON_ADDED_FEATURE_GLSL_TABLE = [
	{
		feature: "shadeGrade",
		anchor: "\t\tvec3 mask = texture(surfaceMaskTexture, uv).rgb;\n",
		text: "\t\tvec4 maskTexel = texture(surfaceMaskTexture, uv);\n\t\tvec3 mask = maskTexel.rgb;\n\t\t// 그늘 경계 옮김: A 를 -1 ~ 1 로 펴 shadeGradeStrength(normalSettings.w) 를 곱해 빛을 받는 몫에 더한다. (0.5 는 그대로)\n\t\tsurface.shadeOffset += (maskTexel.a * 2.0 - 1.0) * normalSettings.w;\n",
	},
	{
		feature: "maximumBrightness",
		anchor: "\t\tcolor = max(albedo * lighting.irradiance * diffuseScale, albedo * surfaceSettings.y) + ",
		text: "\t\t// 밝기 천장: 확산 몫을 바탕색 x maximumBrightness(hairHighlightSettings.w) 위로 올리지 않는다. (lilToon 의 明るさの上限)\n\t\tcolor = min(max(albedo * lighting.irradiance * diffuseScale, albedo * surfaceSettings.y), albedo * hairHighlightSettings.w) + ",
	},
	{
		feature: "vertexShade",
		anchor: "vec3 shadeColorTexel;\nfloat faceLitAmount;\n",
		text: "// 꼭짓점 그늘 값. (x 문턱 채널, y 문턱 배, z 확산 채널, w 확산 세기, 채널 -1 은 없음, 0 ~ 3 은 무늬 칸 x ~ w)\nuniform vec4 vertexShadeSettings;\n// 무늬 칸의 한 채널. (채널 0 ~ 3)\nfloat readVertexShadeChannel(float channel) {\n\treturn dot(surfaceDetail, vec4(equal(vec4(channel), vec4(0.0, 1.0, 2.0, 3.0))));\n}\nvec3 shadeColorTexel;\nfloat faceLitAmount;\n",
	},
	{
		feature: "vertexShade",
		anchor: "\tsurface.shadeOffset = shadeOffset;\n",
		text: "\tsurface.shadeOffset = shadeOffset;\n\tif (vertexShadeSettings.x >= 0.0) {\n\t\t// 꼭짓점 그늘 문턱: 채널을 -1 ~ 1 로 펴 문턱 배를 곱해 빛을 받는 몫에 더한다. (0.5 는 그대로)\n\t\tsurface.shadeOffset += (readVertexShadeChannel(vertexShadeSettings.x) * 2.0 - 1.0) * vertexShadeSettings.y;\n\t}\n",
	},
	{
		feature: "vertexShade",
		anchor: "\tvec3 sunRamp = readShadeRamp(sunCoordinate);\n",
		text: "\tif (vertexShadeSettings.z >= 0.0) {\n\t\t// 꼭짓점 확산 세기: 해를 받는 몫(그림자를 곱하기 전) c 를 mix(1, c, k) 로, k = mix(1, 채널, 확산 세기). (k 가 0 이면 늘 밝음)\n\t\tfloat diffuseAmount = mix(1.0, readVertexShadeChannel(vertexShadeSettings.z), vertexShadeSettings.w);\n\t\tsunCoordinate = mix(shadow, sunCoordinate, diffuseAmount);\n\t\tsunLevelCosine = mix(shadow, sunLevelCosine, diffuseAmount);\n\t}\n\tvec3 sunRamp = readShadeRamp(sunCoordinate);\n",
	},
	{
		feature: "sunOverride",
		anchor: "vec3 shadeColorTexel;\nfloat faceLitAmount;\n",
		text: "// 해 방향 덮기. (빛이 나아가는 월드 방향, 렌더러가 그리기마다 그리기 꼴로 셈해 올린다)\nuniform vec3 sunDirectionOverride;\nvec3 shadeColorTexel;\nfloat faceLitAmount;\n",
	},
	{
		feature: "sunOverride",
		anchor: "\t\tvec3 toSun = -normalize(sunDirection);\n",
		text: "\t\tvec3 toSun = -normalize(sunDirectionOverride);\n",
	},
	{
		feature: "sunOverride",
		anchor: "\n\tvec3 toSun = -normalize(sunDirection);\n",
		text: "\n\t// 해 방향 덮기: 해의 확산, 하이라이트, 머리카락 하이라이트, 림 그늘이 덮은 방향을 쓴다. (그림자 맵은 진짜 해 그대로)\n\tvec3 toSun = -normalize(sunDirectionOverride);\n",
	},
	{
		feature: "rampRows",
		anchor: "\tsurface.uv1 = surfaceUv1;\n",
		text: "\tsurface.uv1 = surfaceUv1;\n\t// 램프 줄: 그리기가 고른 확산 줄(rampRow)을 확산 줄 수 안으로 막아 그 줄의 가운데를 읽는다. (v = (줄 + 0.5) / 전체 줄 수)\n\trampTextureRow = min(rampRow, rampTextureRows.x - 1.0);\n\trampTextureV = (rampTextureRow + 0.5) / rampTextureRows.y;\n",
	},
	{
		feature: "rampRowControl",
		anchor: "\trampTextureRow = min(rampRow, rampTextureRows.x - 1.0);\n",
		text: "\t// 컨트롤 텍스처 G 로 줄 고르기: 0 ~ 1 을 확산 줄 0 ~ (확산 줄 수 - 1) 로 반올림한다. (한 재질에 여러 줄의 램프를 섞는다)\n\trampTextureRow = floor(texture(controlTexture, uv).g * (rampTextureRows.x - 1.0) + 0.5);\n",
	},
	{
		feature: "specularRamp",
		anchor: "\t\tsurface.matcapMask = mask.b;\n",
		text: "\t\tsurface.matcapMask = mask.b;\n\t\t// 반사 램프 좌표 옮김: A 를 -1 ~ 1 로 펴 specularRampOffsetStrength 를 곱한다. (언리얼 툰 프로필의 specular_ramp_offset_texture, 그늘 경계 옮김과 같은 채널)\n\t\tspecularRampOffset = (texture(surfaceMaskTexture, uv).a * 2.0 - 1.0) * specularRampOffsetStrength;\n",
	},
	{
		feature: "specularRamp",
		anchor: "\t\tspecularSum += readLightColor(sunLightColor, lightColorUsage.z) * directOcclusion * readToonSpecular(normal, toSun, viewDirection) * sunLevel;\n",
		text: "\t\t// 반사 램프: 블린 퐁 값을 램프 좌표로 읽은 색이 0.5 문턱과 하이라이트 색을 대신한다. (붕괴3rd 의 Specular ramp, 언리얼 툰 프로필의 specular_ramp)\n\t\tfloat sunBlinn = pow(max(dot(normal, normalize(toSun + viewDirection)), 0.0), specularLight.y);\n\t\tspecularSum += readLightColor(sunLightColor, lightColorUsage.z) * directOcclusion * readSpecularRamp(sunBlinn, max(fwidth(sunBlinn), 0.0001)) * sunLevel;\n",
	},
	{
		feature: "specularRamp",
		anchor: "readToonSpecularWithWidth(blinn, specularEdgeWidth) * level;\n",
		text: "readSpecularRamp(blinn, specularEdgeWidth) * level;\n",
	},
	{
		feature: "specularRamp",
		anchor: "\tlighting.specular = hasSpecular ? specularSum * specularColor * specularLight.x * specularNormalization : vec3(0.0);\n",
		text: "\t// 반사 램프는 색을 램프가 정해 하이라이트 색을 곱하지 않는다.\n\tlighting.specular = hasSpecular ? specularSum * specularLight.x * specularNormalization : vec3(0.0);\n",
	},
	{
		feature: "matcapTransform",
		anchor: "#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\tvec3 matcap = texture(matcapTexture, vec2(viewNormal.x * 0.5 + 0.5, 0.5 - viewNormal.y * 0.5)).rgb * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);\n#else\n\t\tvec3 matcap = toLinear(texture(matcapTexture, vec2(viewNormal.x * 0.5 + 0.5, 0.5 - viewNormal.y * 0.5)).rgb) * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);\n#endif\n\t\tfloat matcapAmount = matcapSettings.y * surface.matcapMask;\n",
		text: "\t\t// 매트캡 꼴: 보기 노멀의 UV 자리(가운데 0, v 는 아래로)를 기울임 고정이면 카메라 기울임만큼 되돌려 돌리고(천사 고리와 같은 cameraRoll), matcapUvRotation 만큼 돌리고, UV 배로 나눠 읽는다.\n\t\t// 흐림은 밉 단계(textureLod, 밉이 없는 텍스처는 0 단계)다. 마스크 반전이면 1 - 매트캡 마스크다. (유니티 툰 셰이더의 MatCap)\n\t\tvec2 matcapOffset = vec2(viewNormal.x, -viewNormal.y) * 0.5;\n\t\tif (matcapOptions.x > 0.5) {\n\t\t\tmatcapOffset = vec2(matcapOffset.x * cameraRoll.x - matcapOffset.y * cameraRoll.y, matcapOffset.x * cameraRoll.y + matcapOffset.y * cameraRoll.x);\n\t\t}\n\t\tmatcapOffset = vec2(matcapOffset.x * matcapShape.z - matcapOffset.y * matcapShape.w, matcapOffset.x * matcapShape.w + matcapOffset.y * matcapShape.z);\n\t\tvec2 matcapUv = matcapOffset * matcapShape.y + 0.5;\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\tvec3 matcap = textureLod(matcapTexture, matcapUv, matcapShape.x).rgb * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);\n#else\n\t\tvec3 matcap = toLinear(textureLod(matcapTexture, matcapUv, matcapShape.x).rgb) * mix(vec3(1.0), sunLightColor, lightColorUsageExtra.y);\n#endif\n\t\tfloat matcapAmount = matcapSettings.y * (matcapOptions.y > 0.5 ? 1.0 - surface.matcapMask : surface.matcapMask);\n",
	},
	{
		feature: "matcapNormalTexture",
		anchor: "\tif (TOON_USES_MATCAP) {\n\t\tvec3 viewNormal = normalize(viewRotation * surface.normal);\n",
		text: "\tif (TOON_USES_MATCAP) {\n\t\t// 매트캡 전용 노멀 맵: 모형 노멀에 그 맵의 노멀(xy 배 matcapNormalScale, UV 는 matcapNormalUvTransform 으로 옮김)을 얹은 노멀로 매트캡을 읽는다. (표면 노멀 맵과 따로)\n\t\tvec2 matcapNormalUv = surfaceUv * matcapNormalUvTransform.zw + matcapNormalUvTransform.xy;\n\t\tvec3 matcapMapNormal = texture(matcapNormalTexture, matcapNormalUv).xyz * 2.0 - 1.0;\n\t\t// 두 채널(BC5) 맵이면 xy 에서 z 를 되살린다.\n\t\tif (isMatcapNormalTwoChannel > 0.5) {\n\t\t\tmatcapMapNormal.z = sqrt(max(0.0, 1.0 - dot(matcapMapNormal.xy, matcapMapNormal.xy)));\n\t\t}\n\t\tvec3 matcapNormal = normalize(readTangentFrame(normalize(worldNormal), matcapNormalUv) * vec3(matcapMapNormal.xy * matcapNormalScale, matcapMapNormal.z));\n\t\tvec3 viewNormal = normalize(viewRotation * matcapNormal);\n",
	},
	{
		feature: "hatching",
		anchor: "\tsurface.glow = surfaceMaterial.x;\n",
		text: "\t// 해칭 무늬: 메인 UV(상자 투영이면 상자 UV, 시차면 옮긴 UV) x hatchingScale 로 읽는다. (모든 화소가 함께 도는 표면 셈에서 읽어 화면 미분이 바르다)\n\thatchingTexel = texture(hatchingTexture, uv * hatchingSettings.x);\n\tsurface.glow = surfaceMaterial.x;\n",
	},
	{
		feature: "hatching",
		anchor: "\tvec3 sunRamp = readShadeRamp(sunCoordinate);\n",
		text: "\t// 해칭: 해를 받는 몫(그림자, 얼굴 그림자 맵, 꼭짓점 그늘 뒤)을 무늬의 분포 곡선으로 읽은 값과 세기로 섞어 램프 좌표로 쓴다. (채움 빛과 점광은 그대로)\n\tsunCoordinate = mix(sunCoordinate, readHatchingPattern(sunCoordinate), hatchingSettings.y);\n\tvec3 sunRamp = readShadeRamp(sunCoordinate);\n",
	},
	{
		feature: "parallax",
		anchor: "\tif (TOON_USES_BASE_TEXTURE) {\n",
		text: "\t// 시차: 모형 노멀의 접선 틀로 시선을 접선 공간에 옮겨 그 xy 에 (높이 - 기준 높이) x 배를 곱한 만큼 메인 UV 를 옮긴다. (높이는 1 이나 컨트롤 텍스처 B, 기울인 시선에서 튀지 않게 z 로 나누지 않는다)\n\tvec3 parallaxView = readViewDirection() * readTangentFrame(normalize(worldNormal), uv);\n\tfloat parallaxHeight = 1.0;\n\tif (parallaxSettings.z > 0.5) {\n\t\tparallaxHeight = texture(controlTexture, uv).b;\n\t}\n\tuv += parallaxView.xy * (parallaxHeight - parallaxSettings.y) * parallaxSettings.x;\n\tif (TOON_USES_BASE_TEXTURE) {\n",
	},
	{
		feature: "emissionAnimation",
		anchor: "\tvec3 emission = toLinear(emissiveColor.rgb) * emissiveColor.a;\n",
		text: "\tvec3 emission = toLinear(emissiveColor.rgb) * emissiveColor.a;\n\t// 빛남 애니메이션: 빛남 텍스처 UV 를 가운데 둘레로 돌리고 흐르게 한다. (왕복이면 시간을 0 에서 1 로 갔다 0 으로 접는다)\n\tfloat emissionTime = emissionAnimation.w > 0.5 ? 1.0 - abs(fract(frameTime * 0.5) * 2.0 - 1.0) : frameTime;\n\tfloat emissionAngle = emissionTime * emissionAnimation.z;\n\tvec2 emissionOffset = uv - 0.5;\n\tvec2 emissionUv = vec2(emissionOffset.x * cos(emissionAngle) - emissionOffset.y * sin(emissionAngle), emissionOffset.x * sin(emissionAngle) + emissionOffset.y * cos(emissionAngle)) + 0.5 + emissionTime * emissionAnimation.xy;\n\t// 시간 색과 시점 색을 빛남 색에 곱한다. (시점 색은 가장자리일수록, 노멀 맵 앞의 모형 노멀로 센다)\n\temission *= mix(vec3(1.0), toLinear(emissionColorShift.rgb), 0.5 + 0.5 * sin(frameTime * emissionColorShift.a));\n\temission *= mix(vec3(1.0), toLinear(emissionViewShift.rgb), (1.0 - clamp(dot(normalize(worldNormal), readViewDirection()), 0.0, 1.0)) * emissionViewShift.a);\n",
	},
	{
		feature: "emissionAnimation",
		anchor: "\t\temission *= texture(emissiveTexture, uv).rgb;\n",
		text: "\t\temission *= texture(emissiveTexture, emissionUv).rgb;\n",
	},
	{
		feature: "emissionAnimation",
		anchor: "\t\temission *= toLinear(texture(emissiveTexture, uv).rgb);\n",
		text: "\t\temission *= toLinear(texture(emissiveTexture, emissionUv).rgb);\n",
	},
	{
		feature: "dissolve",
		anchor: "\tvec3 emission = surface.emission + albedo * surface.glow * glowScale;\n",
		text: "\t// 디졸브: 녹은 자리를 버리고(비치는 그리기는 불투명도에 남김을 곱함), 경계 폭 안의 바탕색을 디졸브 색 쪽으로 섞고 빛남을 더한다.\n\tfloat dissolveValue = readDissolveValue();\n\tsurface.alpha *= applyDissolve(dissolveValue);\n\tfloat dissolveEdge = readDissolveEdge(dissolveValue);\n\tvec3 dissolveEdgeColor = toLinear(dissolveColor.rgb);\n\talbedo = mix(albedo, dissolveEdgeColor, dissolveEdge);\n\tvec3 emission = surface.emission + albedo * surface.glow * glowScale + dissolveEdgeColor * (dissolveColor.a * dissolveEdge);\n",
	},
	{
		feature: "rimShade",
		anchor: "\tlighting.irradiance = irradiance;\n",
		text: "\t// 림 그늘: 가장자리(프레넬)를 림 그늘 색으로 곱해 확산(바탕빛, 채움 빛, 점광 포함)을 그늘처럼 어둡게 한다. (노멀은 모형 노멀과 표면 노멀을 노멀 맵 세기로 섞고, 림 마스크가 곱해진다)\n\tvec3 rimShadeNormal = normalize(mix(normalize(worldNormal), normal, rimShadeShape.w));\n\tfloat rimShadeTerm = pow(1.0 - clamp(dot(rimShadeNormal, viewDirection), 0.0, 1.0), rimShadeShape.z);\n\tfloat rimShadeFeather = max(rimShadeShape.y, max(fwidth(rimShadeTerm), 0.0001));\n\tirradiance *= mix(vec3(1.0), rimShadeColor.rgb, smoothstep(rimShadeShape.x - rimShadeFeather, rimShadeShape.x + rimShadeFeather, rimShadeTerm) * rimShadeColor.a * surface.rimMask);\n\tlighting.irradiance = irradiance;\n",
	},
	{
		feature: "backlight",
		anchor: "\tlighting.shadow = shadow;\n",
		text: "\t// 역광: 해가 뒤에 있을 때 가장자리에 드는 빛을 림에 더한다. (림의 빛 색 쓰기와 림 마스크를 같이 쓴다)\n\t// 범위 값은 해 반대쪽 반 램버트와 프레넬을 시선 방향의 영향도로 섞은 것, 지향성은 해에서 오는 빛이 카메라 쪽으로 향하는 몫을 곱하는 몫이다.\n\tfloat backlightBehind = clamp(dot(-toSun, viewDirection), 0.0, 1.0);\n\tfloat backlightTerm = mix(dot(normal, -toSun) * 0.5 + 0.5, 1.0 - clamp(dot(normal, viewDirection), 0.0, 1.0), backlightShape.w);\n\tfloat backlightFeather = max(backlightShape.y, max(fwidth(backlightTerm), 0.0001));\n\tfloat backlightAmount = smoothstep(backlightShape.x - backlightFeather, backlightShape.x + backlightFeather, backlightTerm) * mix(1.0, backlightBehind, backlightShape.z) * mix(1.0, shadow, backlightOptions.x);\n\tif (!gl_FrontFacing && backlightOptions.y > 0.5) {\n\t\tbacklightAmount = 0.0;\n\t}\n\tlighting.rim += backlightColor * mix(vec3(1.0), sunLightColor, lightColorUsage.w) * backlightAmount;\n\tlighting.shadow = shadow;\n",
	},
	{
		feature: "lightProbeDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5) * ambientOcclusion;\n",
		text: "\t// 라이트 프로브 바탕빛: 하늘과 땅 반구 대신 물체 자리의 프로브를 받는다. (프로브의 빛은 방사 휘도라 뒤의 ÷π 를 미리 되돌린다)\n\tvec3 irradiance = sunLight + readLightProbeIrradiance(normal) * (energyNormalized > 0.5 ? 3.14159265 : 1.0) * ambientOcclusion;\n",
	},
	{
		feature: "lightProbeDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5);\n",
		text: "\tvec3 irradiance = sunLight + readLightProbeIrradiance(normal) * (energyNormalized > 0.5 ? 3.14159265 : 1.0);\n",
	},
	{
		feature: "lightmapDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5) * ambientOcclusion;\n",
		text: "\t// 라이트맵 바탕빛: 하늘과 땅 반구 대신 구운 빛을 받는다. (구운 빛은 방사 휘도라 뒤의 ÷π 를 미리 되돌린다)\n\tvec3 irradiance = sunLight + readLightmapIrradiance(surface.uv1, normal, normalize(worldNormal)) * (energyNormalized > 0.5 ? 3.14159265 : 1.0) * ambientOcclusion;\n",
	},
	{
		feature: "lightmapDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5);\n",
		text: "\tvec3 irradiance = sunLight + readLightmapIrradiance(surface.uv1, normal, normalize(worldNormal)) * (energyNormalized > 0.5 ? 3.14159265 : 1.0);\n",
	},
	{
		feature: "environmentDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5) * ambientOcclusion;\n",
		text: "\t// 환경 바탕빛: 하늘과 땅 반구 대신 환경의 구면 조화 함수를 받는다. (환경의 빛은 방사 휘도라 뒤의 ÷π 를 미리 되돌린다)\n\tvec3 irradiance = sunLight + readEnvironmentIrradiance(normal) * (energyNormalized > 0.5 ? 3.14159265 : 1.0) * ambientOcclusion;\n",
	},
	{
		feature: "environmentDiffuse",
		anchor: "\tvec3 irradiance = sunLight + mix(groundColor, skyColor, normal.y * 0.5 + 0.5);\n",
		text: "\tvec3 irradiance = sunLight + readEnvironmentIrradiance(normal) * (energyNormalized > 0.5 ? 3.14159265 : 1.0);\n",
	},
	{
		feature: "ambientOcclusionColor",
		anchor: "\tfloat ambientOcclusion = readAmbientOcclusion();\n\tfloat directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - ambientOcclusion);\n",
		text: "\t// 모서리 어둠의 색: 보임 하나 대신 채널마다의 보임을 바탕빛과 직접 빛에 곱한다. (고정 색이나 바탕색으로 물드는 다중 반사)\n\tvec3 ambientOcclusion = readAmbientOcclusionColor(readAmbientOcclusion(), occlusionAlbedo);\n\tvec3 directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - ambientOcclusion);\n",
	},
	{
		feature: "ambientOcclusionColor",
		anchor: "\t\tToonLighting lighting = readLighting(surface);\n",
		text: "\t\tocclusionAlbedo = albedo;\n\t\tToonLighting lighting = readLighting(surface);\n",
	},
	{
		feature: "surfaceCoverage",
		anchor: "\t\topacity *= texel.a;\n",
		text: "\t\topacity *= mix(texel.a, 1.0, textureAlphaIgnored);\n",
	},
	{
		feature: "uvMotion",
		anchor: "\tvec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;\n",
		text: "\tvec2 uv = applyUvMotion(surfaceUv * uvTransform.zw, uvTransform.xy);\n",
	},
	{
		feature: "rimLift",
		anchor: "\t\tfloat rimTerm = pow(1.0 - clamp(dot(normal, viewDirection), 0.0, 1.0), rimLight.a);\n",
		text: "\t\tfloat rimTerm = pow(clamp(1.0 - dot(normal, viewDirection) + rimLift, 0.0, 1.0), rimLight.a);\n",
	},
];

// 더하는 갈래의 몸 조각 셰이더 머리 글. (켠 갈래만 SOLID_FRAGMENT_HEAD 의 닻 글을 바꿔 넣는다, 본문 표 TOON_ADDED_FEATURE_GLSL_TABLE 과 같은 꼴, 러스트 판 표와 같은 차례)
// - rampRows 여러 줄 램프: 램프 텍스처를 읽는 세 함수(readShadeRamp, readShadeRampWithWidth, readShadeLevelRange)의 v 0.5 를 고른 줄의 v 로 바꾼다. (줄 r 은 (r + 0.5) / 전체 줄 수)
//   본문에서 그리기의 rampRow 를 확산 줄 수 안으로 막아 줄을 고르고, rampRowControl 이면 컨트롤 텍스처 G x (확산 줄 수 - 1) 을 반올림한 줄이다. 값은 빛 유니폼 rampTextureRows 와 그리기 유니폼 rampRow 다.
//   붕괴3rd (https://docswell.com/s/UnityJapan/KWLQP5-unite-tokyo-20183rd) 23 쪽 "Multi-Channel 2D Ramp", 25 쪽 "For both diffuse & highlight"
// - specularRamp 반사 램프: 해와 점광의 하이라이트를 블린 퐁 값 + 좌표 옮김을 램프 좌표로 읽은 색으로 바꾼다. (0.5 문턱과 하이라이트 색 곱을 대신한다)
//   램프 텍스처의 반사 줄(확산 줄 수 + 고른 줄)이 먼저, 다음은 반사 램프 칸(그늘 램프 칸과 같은 셈, 4 칸까지)이다. 좌표 옮김은 (마스크 텍스처 A x 2 - 1) x specularRampOffsetStrength 다.
//   붕괴3rd (위 주소) 23 쪽 "Specular ramp"
//   언리얼 툰 프로필 specular_ramp, specular_ramp_offset_texture (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct) "Defines the specular ramp."
// - hatching, parallax, emissionAnimation 은 그 유니폼(과 해칭 무늬 읽기 함수)을 선언한다. (셈은 본문 표의 머리말)
// - dissolve 는 디졸브 유니폼과 함수(DISSOLVE_FRAGMENT_GLSL)를 넣는다. (바깥선, 그림자 깊이, 선의 판과 같은 글)
// - characterShadow 와 shadowExtinction 은 정의를 넣고, 둘 가운데 하나라도 켜면 해 그림자 받기 함수를 SHADOW_REGION_GLSL 로 바꾼다. (TOON_SHADOW_REGION_FEATURE)
//   shadowExtinction 은 비교 샘플러 선언도 날 깊이 샘플러로 바꾼다. (렌더러가 그 유닛에 비교를 끈 샘플러 객체를 묶는다)
const TOON_SHADOW_REGION_FEATURE = "shadowRegion"; // 표에서만 쓰는 이름. (갈래 비트가 아니다, composeToonProgramSources 가 두 갈래를 보고 넣는다)
// 캐릭터 그림자 칸의 몸 정점 셰이더 글. (칸 자리를 장면 칸과 같은 셈으로 낸다)
const TOON_CHARACTER_SHADOW_VERTEX_GLSL_TABLE = [
	{ feature: "characterShadow", anchor: CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, text: CHARACTER_SHADOW_VERTEX_HEAD_GLSL },
	{ feature: "characterShadow", anchor: CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, text: CHARACTER_SHADOW_VERTEX_BODY_GLSL },
];
const TOON_ADDED_FEATURE_HEAD_GLSL_TABLE = [
	{
		feature: "rampRows",
		anchor: "uniform float rampTextureEnabled;\nuniform sampler2D rampTexture;\n",
		text: "uniform float rampTextureEnabled;\nuniform sampler2D rampTexture;\n// 여러 줄 램프. (x 확산 줄 수, y 전체 줄 수, 줄 r 은 v = (r + 0.5) / 전체 줄 수, 반사 줄은 확산 줄 수만큼 아래)\n#define TOON_RAMP_ROWS\nuniform vec2 rampTextureRows;\n// 그리기가 고른 확산 줄. (0 부터, 셰이더가 확산 줄 수 - 1 로 막는다)\nuniform float rampRow;\n// 이 화소가 읽는 확산 줄과 그 v. (readSurface 가 정한다)\nfloat rampTextureRow = 0.0;\nfloat rampTextureV = 0.5;\n",
	},
	{
		feature: "rampRows",
		anchor: "vec3 readShadeRamp(float coordinate) {\n\tif (TOON_USES_RAMP_TEXTURE) {\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\treturn textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb;\n#else\n\t\treturn toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb);\n",
		text: "vec3 readShadeRamp(float coordinate) {\n\tif (TOON_USES_RAMP_TEXTURE) {\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\treturn textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), rampTextureV), 0.0).rgb;\n#else\n\t\treturn toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), rampTextureV), 0.0).rgb);\n",
	},
	{
		feature: "rampRows",
		anchor: "vec3 readShadeRampWithWidth(float coordinate, float edgeWidth) {\n\tif (TOON_USES_RAMP_TEXTURE) {\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\treturn textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb;\n#else\n\t\treturn toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), 0.5), 0.0).rgb);\n",
		text: "vec3 readShadeRampWithWidth(float coordinate, float edgeWidth) {\n\tif (TOON_USES_RAMP_TEXTURE) {\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\treturn textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), rampTextureV), 0.0).rgb;\n#else\n\t\treturn toLinear(textureLod(rampTexture, vec2(clamp(coordinate, 0.0, 1.0), rampTextureV), 0.0).rgb);\n",
	},
	{
		feature: "rampRows",
		anchor: "\t\tbottom = readLuminance(textureLod(rampTexture, vec2(0.0, 0.5), 0.0).rgb);\n\t\ttop = readLuminance(textureLod(rampTexture, vec2(1.0, 0.5), 0.0).rgb);\n#else\n\t\tbottom = readLuminance(toLinear(textureLod(rampTexture, vec2(0.0, 0.5), 0.0).rgb));\n\t\ttop = readLuminance(toLinear(textureLod(rampTexture, vec2(1.0, 0.5), 0.0).rgb));\n",
		text: "\t\tbottom = readLuminance(textureLod(rampTexture, vec2(0.0, rampTextureV), 0.0).rgb);\n\t\ttop = readLuminance(textureLod(rampTexture, vec2(1.0, rampTextureV), 0.0).rgb);\n#else\n\t\tbottom = readLuminance(toLinear(textureLod(rampTexture, vec2(0.0, rampTextureV), 0.0).rgb));\n\t\ttop = readLuminance(toLinear(textureLod(rampTexture, vec2(1.0, rampTextureV), 0.0).rgb));\n",
	},
	{
		feature: "specularRamp",
		anchor: "uniform vec3 specularLight;\nuniform vec3 specularColor;\n",
		text: "uniform vec3 specularLight;\nuniform vec3 specularColor;\n// 반사 램프 칸. (칸마다 자리, 부드러움, 선형 색, 2 ~ 4 칸, 0 이면 램프 텍스처의 반사 줄이나 0.5 문턱)\nuniform int specularStopCount;\nuniform float specularStopPositions[4];\nuniform float specularStopFeathers[4];\nuniform vec3 specularStopColors[4];\n// 반사 램프 좌표 옮김 세기. (그리기마다, 마스크 텍스처 A 를 -1 ~ 1 로 펴 곱한다)\nuniform float specularRampOffsetStrength;\n// 이 화소의 반사 램프 좌표 옮김. (readSurface 가 정한다)\nfloat specularRampOffset = 0.0;\n",
	},
	{
		feature: "specularRamp",
		anchor: "float readToonSpecularWithWidth(float blinn, float edgeWidth) {\n\treturn mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, blinn), blinn, specularLight.z);\n}\n",
		text: "float readToonSpecularWithWidth(float blinn, float edgeWidth) {\n\treturn mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, blinn), blinn, specularLight.z);\n}\n// 반사 램프 읽기. (블린 퐁 값과 좌표 옮김의 합을 램프 좌표로, 램프 텍스처의 반사 줄이 먼저, 다음은 반사 램프 칸, 둘 다 없으면 0.5 문턱 x 하이라이트 색)\nvec3 readSpecularRamp(float blinn, float edgeWidth) {\n\tfloat coordinate = blinn + specularRampOffset;\n#ifdef TOON_RAMP_ROWS\n\tif (TOON_USES_RAMP_TEXTURE && rampTextureRows.y > rampTextureRows.x + 0.5) {\n\t\tvec2 rampUv = vec2(clamp(coordinate, 0.0, 1.0), (rampTextureRows.x + rampTextureRow + 0.5) / rampTextureRows.y);\n#ifdef VANILLA_COLOR_SPACE_LINEAR\n\t\treturn textureLod(rampTexture, rampUv, 0.0).rgb;\n#else\n\t\treturn toLinear(textureLod(rampTexture, rampUv, 0.0).rgb);\n#endif\n\t}\n#endif\n\tif (specularStopCount >= 2) {\n\t\tvec3 color = specularStopColors[0];\n\t\tfor (int index = 1; index < 4; ++index) {\n\t\t\tif (index >= specularStopCount) {\n\t\t\t\tbreak;\n\t\t\t}\n\t\t\tfloat feather = max(specularStopFeathers[index], edgeWidth);\n\t\t\tcolor = mix(color, specularStopColors[index], clamp((coordinate - specularStopPositions[index] + feather) / feather, 0.0, 1.0));\n\t\t}\n\t\treturn color;\n\t}\n\treturn specularColor * mix(smoothstep(0.5 - edgeWidth, 0.5 + edgeWidth, coordinate), coordinate, specularLight.z);\n}\n",
	},
	{
		feature: "matcapTransform",
		anchor: "uniform sampler2D matcapTexture;\n",
		text: "uniform sampler2D matcapTexture;\n// 매트캡 꼴. (x 흐림 밉 단계, y 1 / UV 배, z 와 w 는 UV 돌림의 cos 와 sin)\nuniform vec4 matcapShape;\n// 매트캡 고르기. (x 기울임 고정, y 마스크 반전, 켜면 1)\nuniform vec2 matcapOptions;\n",
	},
	{
		feature: "matcapNormalTexture",
		anchor: "uniform sampler2D matcapTexture;\n",
		text: "uniform sampler2D matcapTexture;\n// 매트캡 전용 노멀 맵과 그 xy 배, UV 옮김. (u, v, u 배, v 배)\nuniform sampler2D matcapNormalTexture;\nuniform float matcapNormalScale;\nuniform vec4 matcapNormalUvTransform;\nuniform float isMatcapNormalTwoChannel;\n",
	},
	{
		feature: "hatching",
		anchor: "uniform sampler2D controlTexture;\n",
		text: "uniform sampler2D controlTexture;\n// 해칭 무늬 텍스처와 분포 곡선. (levels 는 R, G, B, A 의 받는 몫 자리, settings 는 x UV 배, y 세기)\nuniform sampler2D hatchingTexture;\nuniform vec4 hatchingLevels;\nuniform vec2 hatchingSettings;\n// 이 화소의 해칭 무늬 텍셀. (readSurface 가 정한다)\nvec4 hatchingTexel = vec4(1.0);\n// 해칭 무늬 값. (받는 몫 1 이상은 흰색 1, 분포 곡선의 네 자리에서 R, G, B, A, 사이는 선형으로 섞고 A 자리 아래는 A)\nfloat readHatchingPattern(float coordinate) {\n\tif (coordinate >= 1.0) {\n\t\treturn 1.0;\n\t}\n\tif (coordinate >= hatchingLevels.x) {\n\t\treturn mix(hatchingTexel.r, 1.0, clamp((coordinate - hatchingLevels.x) / max(1.0 - hatchingLevels.x, 0.00001), 0.0, 1.0));\n\t}\n\tif (coordinate >= hatchingLevels.y) {\n\t\treturn mix(hatchingTexel.g, hatchingTexel.r, clamp((coordinate - hatchingLevels.y) / max(hatchingLevels.x - hatchingLevels.y, 0.00001), 0.0, 1.0));\n\t}\n\tif (coordinate >= hatchingLevels.z) {\n\t\treturn mix(hatchingTexel.b, hatchingTexel.g, clamp((coordinate - hatchingLevels.z) / max(hatchingLevels.y - hatchingLevels.z, 0.00001), 0.0, 1.0));\n\t}\n\tif (coordinate >= hatchingLevels.w) {\n\t\treturn mix(hatchingTexel.a, hatchingTexel.b, clamp((coordinate - hatchingLevels.w) / max(hatchingLevels.z - hatchingLevels.w, 0.00001), 0.0, 1.0));\n\t}\n\treturn hatchingTexel.a;\n}\n",
	},
	{
		feature: "parallax",
		anchor: "uniform sampler2D controlTexture;\n",
		text: "uniform sampler2D controlTexture;\n// 시차. (x 배, y 기준 높이, z 높이를 컨트롤 텍스처 B 에서 읽으면 1)\nuniform vec3 parallaxSettings;\n",
	},
	{
		feature: "emissionAnimation",
		anchor: "uniform sampler2D emissiveTexture;\n",
		text: "uniform sampler2D emissiveTexture;\n// 빛남 애니메이션. (x, y 초당 UV 흐름, z 초당 돌림 라디안, w 왕복이면 1)\nuniform vec4 emissionAnimation;\n// 시간 색 바꿈. (rgb sRGB 색, a 초당 라디안, 끄면 흰색)\nuniform vec4 emissionColorShift;\n// 시점 색 바꿈. (rgb sRGB 색, a 몫)\nuniform vec4 emissionViewShift;\n",
	},
	{
		feature: "dissolve",
		anchor: "uniform sampler2D controlTexture;\n",
		text: "uniform sampler2D controlTexture;\n" + DISSOLVE_FRAGMENT_GLSL,
	},
	{
		feature: "characterShadow",
		anchor: "in vec4 lightSpacePosition;\n",
		text: CHARACTER_SHADOW_DEFINE_GLSL + "in vec4 lightSpacePosition;\n",
	},
	{
		feature: "shadowExtinction",
		anchor: "in vec4 lightSpacePosition;\n",
		text: SHADOW_EXTINCTION_DEFINE_GLSL + "in vec4 lightSpacePosition;\n",
	},
	{
		feature: "shadowExtinction",
		anchor: "uniform sampler2DShadow shadowTexture;\n",
		text: "uniform highp sampler2D shadowTexture;\n",
	},
	{
		feature: TOON_SHADOW_REGION_FEATURE,
		anchor: SUN_SHADOW_CHUNK,
		text: SHADOW_REGION_GLSL,
	},
	{
		feature: "rimShade",
		anchor: "uniform vec4 shadeRimLight;\n",
		text: "uniform vec4 shadeRimLight;\n// 림 그늘. (rgb 선형 색, a 세기)\nuniform vec4 rimShadeColor;\n// 림 그늘 꼴. (x 범위, y 흐림, z 프레넬 거듭제곱, w 노멀 맵 세기)\nuniform vec4 rimShadeShape;\n",
	},
	{
		feature: "backlight",
		anchor: "uniform vec4 shadeRimLight;\n",
		text: "uniform vec4 shadeRimLight;\n// 역광 색. (선형)\nuniform vec3 backlightColor;\n// 역광 꼴. (x 범위, y 흐림, z 지향성, w 시선 방향의 영향도)\nuniform vec4 backlightShape;\n// 역광 고르기. (x 그림자 받기, y 뒷면에서 끔, 켜면 1)\nuniform vec2 backlightOptions;\n",
	},
	{
		feature: "lightProbeDiffuse",
		anchor: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n",
		text: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n" + LIGHT_PROBE_IRRADIANCE_GLSL,
	},
	{
		feature: "lightmapDiffuse",
		anchor: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n",
		text: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n" + readLightmapGlsl(false, false),
	},
	{
		feature: "lightmapDirection",
		anchor: LIGHTMAP_PLAIN_GLSL,
		text: LIGHTMAP_DIRECTION_GLSL,
	},
	{
		feature: "environmentDiffuse",
		anchor: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n",
		text: "uniform vec3 skyColor;\nuniform vec3 groundColor;\n" + ENVIRONMENT_IRRADIANCE_GLSL,
	},
	{
		feature: "ambientOcclusionColor",
		anchor: "float readAmbientOcclusion() {\n",
		text: AMBIENT_OCCLUSION_COLOR_GLSL + "// 이 화소의 바탕색. (선형, 틴트 뒤, 다중 반사가 읽는다)\nvec3 occlusionAlbedo = vec3(0.0);\nfloat readAmbientOcclusion() {\n",
	},
	{
		feature: "surfaceCoverage",
		anchor: "uniform sampler2D baseColorTexture;\n",
		text: "uniform sampler2D baseColorTexture;\n// 바탕 텍스처의 알파를 읽지 않으면 1. (glTF OPAQUE)\nuniform float textureAlphaIgnored;\n",
	},
	{
		feature: "uvMotion",
		anchor: "uniform sampler2D baseColorTexture;\n",
		text: "uniform sampler2D baseColorTexture;\n" + UV_MOTION_GLSL,
	},
	{
		feature: "rimLift",
		anchor: "uniform vec2 rimShape;\n",
		text: "uniform vec2 rimShape;\n// 림 들기. (1 - N.V 에 더한다)\nuniform float rimLift;\n",
	},
];

//==============================================================================
// 넣을 더하는 갈래 고르기. (켤 갈래 가운데 지울 갈래에 없고 기대는 갈래가 들어가는 것, composeToonProgramSources 와 readToonSolidSamplerCount 가 같은 셈을 쓴다)
// - rampRows 는 램프 텍스처 갈래(rampTexture)를 지우지 않은 몸에만, rampRowControl 은 rampRows 가 들어가는 몸에만 넣는다. (기대는 글이 없으면 셈이 없어 넣지 않는다)
// - matcapTransform 과 matcapNormalTexture 는 매트캡 갈래(matcap)를 지우지 않은 몸에만 넣는다.
// - characterShadow 와 shadowExtinction 은 그림자 갈래(shadow)를 지우지 않은 몸에만 넣는다.
// - lightmapDiffuse, lightProbeDiffuse, environmentDiffuse 는 같은 바탕빛 자리라 함께 켜면 앞의 것만 넣는다. lightmapDirection 은 lightmapDiffuse 가 들어가는 몸에만 넣는다.
// - ambientOcclusionColor 는 모서리 어둠 몸에만 넣는다. (composeToonProgramSources 가 가른다)
// - rimLift 는 림 갈래(rim)를 지우지 않은 몸에만 넣는다.
//==============================================================================
/**
 * @param { Array<string> } enabledFeatures - 켤 더하는 갈래 이름.
 * @param { Array<string> } disabledFeatures - 지울 기능 갈래 이름.
 * @returns { Array<string> } 넣을 더하는 갈래 이름. (enabledFeatures 의 차례)
 */
function readActiveAddedFeatures(enabledFeatures, disabledFeatures) {
	const isRampRowsActive = enabledFeatures.includes("rampRows") && !disabledFeatures.includes("rampRows") && !disabledFeatures.includes("rampTexture");
	const isMatcapActive = !disabledFeatures.includes("matcap");
	const isShadowActive = !disabledFeatures.includes("shadow");
	const isLightmapActive = enabledFeatures.includes("lightmapDiffuse") && !disabledFeatures.includes("lightmapDiffuse");
	const isLightProbeActive = enabledFeatures.includes("lightProbeDiffuse") && !disabledFeatures.includes("lightProbeDiffuse");
	const isRimActive = !disabledFeatures.includes("rim");
	return enabledFeatures.filter((feature) => !disabledFeatures.includes(feature) && (feature !== "rimLift" || isRimActive) && (feature !== "environmentDiffuse" || (!isLightProbeActive && !isLightmapActive)) && (feature !== "lightProbeDiffuse" || !isLightmapActive) && (feature !== "lightmapDirection" || isLightmapActive) && ((feature !== "rampRows" && feature !== "rampRowControl") || isRampRowsActive) && ((feature !== "matcapTransform" && feature !== "matcapNormalTexture") || isMatcapActive) && ((feature !== "characterShadow" && feature !== "shadowExtinction") || isShadowActive));
}

//==============================================================================
// 몸 조각 셰이더 글에 더하는 갈래 넣기. (표의 차례, 켠 갈래의 닻 글을 바꾼다)
//==============================================================================
/**
 * @param { string } fragmentBody - 몸 조각 셰이더 글. (SOLID_FRAGMENT_BODY 나 SOLID_FRAGMENT_HEAD)
 * @param { Array<string> } enabledFeatures - 켤 더하는 갈래 이름.
 * @param { Array<object> } [glslTable] - 넣을 글 표. (기본 본문 표 TOON_ADDED_FEATURE_GLSL_TABLE, 머리는 TOON_ADDED_FEATURE_HEAD_GLSL_TABLE)
 * @returns { string } 갈래를 넣은 글. (켤 갈래가 없으면 그대로)
 */
function insertAddedFeatures(fragmentBody, enabledFeatures, glslTable = TOON_ADDED_FEATURE_GLSL_TABLE) {
	let body = fragmentBody;
	for (const glsl of glslTable) {
		if (!enabledFeatures.includes(glsl.feature)) {
			continue;
		}
		const anchorIndex = body.indexOf(glsl.anchor);
		if (anchorIndex < 0 || body.indexOf(glsl.anchor, anchorIndex + 1) >= 0) {
			throw new System.Error(`toon fragment shader has no single anchor for the feature: ${glsl.feature}`);
		}
		body = body.slice(0, anchorIndex) + glsl.text + body.slice(anchorIndex + glsl.anchor.length);
	}
	return body;
}

//==============================================================================
// 바깥선 셰이더 글에 바깥선 갈래 넣기. (켤 갈래가 없으면 그대로, TOON_OUTLINE_FEATURE_LIST 의 이름)
// - 갈래가 하나라도 켜지면 블록 칸(outlineBlock)을, 색 텍스처나 바탕색 섞기가 켜지면 텍스처 좌표(outlineSurfaceUv)와 선 색 셈(outlineLineColor)을 같이 넣는다.
//==============================================================================
/**
 * @param { string } vertexBody - 바깥선 정점 셰이더 몸통. (OUTLINE_VERTEX_BODY)
 * @param { string } fragmentShader - 바깥선 조각 셰이더. (OUTLINE_FRAGMENT_SHADER)
 * @param { Array<string> } outlineFeatures - 켤 바깥선 갈래 이름.
 * @returns { object } { vertexBody, fragmentShader } 갈래를 넣은 글.
 */
function insertOutlineFeatures(vertexBody, fragmentShader, outlineFeatures) {
	if (outlineFeatures.length === 0) {
		return { vertexBody: vertexBody, fragmentShader: fragmentShader };
	}
	const featureList = ["outlineBlock"].concat(outlineFeatures);
	if (outlineFeatures.includes("outlineColorTexture") || outlineFeatures.includes("outlineBaseColor")) {
		featureList.push("outlineSurfaceUv", "outlineLineColor");
	}
	if (outlineFeatures.includes("uvMotion")) {
		const motionFeatureTable = { outlineWidthTexture: ["outlineWidthUvMotion"], outlineColorTexture: ["outlineSurfaceUvMotion", "outlineColorUvMotion"], outlineBaseColor: ["outlineSurfaceUvMotion", "outlineBaseUvMotion"] };
		for (const [feature, motionFeatures] of System.Object.entries(motionFeatureTable)) {
			if (outlineFeatures.includes(feature)) {
				featureList.push(...motionFeatures);
			}
		}
	}
	return { vertexBody: insertAddedFeatures(vertexBody, featureList, TOON_OUTLINE_VERTEX_GLSL_TABLE), fragmentShader: insertAddedFeatures(fragmentShader, featureList, TOON_OUTLINE_FRAGMENT_GLSL_TABLE) };
}


//==============================================================================
// 머티리얼과 인스턴스 꼴로 세 프로그램의 소스 짓기. (둘 다 null 이면 기본 프로그램)
//==============================================================================
/**
 * @param { ToonMaterial | null } material - 셰이더 조각을 끼울 머티리얼. (null 이면 빈 조각)
 * @param { ToonInstanceLayout | null } instanceLayout - 사용자 어트리뷰트를 선언할 인스턴스 꼴. (null 이면 없음)
 * @param { boolean } [isAmbientOcclusion] - 몸 조각 셰이더에 TOON_AMBIENT_OCCLUSION 을 정의해 모서리 어둠 텍스처를 바탕빛에 곱할지. (기본 false)
 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, linear 면 소스마다 #define VANILLA_COLOR_SPACE_LINEAR 1 이 들어간다)
 * @param { Array<string> } [disabledFeatures] - 몸 조각 셰이더에서 컴파일 때 지울 기능 갈래. (baseTexture, emissiveTexture, decalTexture, matcap, angelRing, rampTexture, shadeStops, rim, shadeRim, shadow, intensityLimit, normalMap, boxProjection, maskTexture, shadeColorTexture, faceShadowTexture, hairHighlight, hairShiftTexture, pointSpot, pointDecay, pointRange, alphaTest, pointLights, specular 가운데, 기본은 없음, 지운 갈래를 그리기 때 켜면 그 갈래는 그려지지 않는다. 렌더러는 그리기가 쓰지 않는 갈래를 스스로 알아 넘긴다)
 * @param { boolean } [isMorphed] - 세 정점 셰이더에 모프 타깃(TOON_MORPH_GLSL)을 넣을지. (기본 false 면 소스가 모프를 넣기 전과 바이트까지 같다, 렌더러는 모프 가중치를 쓰는 그리기만 참으로 짓는다)
 * @param { boolean } [isLodFaded] - 조각 셰이더 넷(몸, 바깥선, 그림자 깊이, 알파 시험 그림자 깊이)에 LOD 교차 페이드 디더를 넣을지. (기본 false 면 소스가 디더를 넣기 전과 바이트까지 같다, 렌더러는 꼴의 lodFade 가 1 보다 작은 그리기만 참으로 짓는다)
 * @param { Array<string> } [enabledFeatures] - 몸 조각 셰이더에 넣을 더하는 갈래. (shadeGrade, maximumBrightness, vertexShade, sunOverride, rampRowControl, matcapTransform, matcapNormalTexture, hatching, parallax, emissionAnimation, dissolve, characterShadow, shadowExtinction, surfaceCoverage, uvMotion, rampRows, specularRamp, rimShade, backlight, environmentDiffuse, lightProbeDiffuse, lightmapDiffuse, lightmapDirection, ambientOcclusionColor, rimLift 가운데, 기본은 없음, 없으면 소스가 갈래를 더하기 전과 바이트까지 같다, 렌더러는 그 갈래의 꼴을 켠 그리기만 넣는다, disabledFeatures 에도 있으면 넣지 않는다, rampRows 는 rampTexture 를 지우지 않을 때만, rampRowControl 은 rampRows 가 들어갈 때만, matcapTransform 과 matcapNormalTexture 는 matcap 을, characterShadow 와 shadowExtinction 은 shadow 를 지우지 않을 때만, ambientOcclusionColor 는 isAmbientOcclusion 이 참일 때만 넣는다)
 * @param { Array<string> } [outlineFeatures] - 바깥선 셰이더에 넣을 바깥선 갈래. (outlineWidthTexture, outlineColorTexture, outlineBaseColor, dissolve, outlineVertexDepth, uvMotion 가운데, 기본은 없음, 없으면 바깥선 소스가 바이트까지 그대로다, 렌더러는 그 꼴을 켠 그리기만 넣는다, 몸과 그림자 깊이 소스는 바뀌지 않는다)
 * @param { Array<string> } [depthFeatures] - 그림자 깊이 셰이더 둘에 넣을 갈래. (dissolve 와 uvMotion, 기본은 없음, 없으면 그림자 깊이 소스가 바이트까지 그대로다, 렌더러는 그 꼴을 켠 그리기만 넣는다, uvMotion 은 알파 시험 그림자 깊이에만 들어간다)
 * @returns { object } 세 프로그램의 소스와 어트리뷰트 자리. ({ solidVertexShader, solidFragmentShader, outlineVertexShader, outlineFragmentShader, depthVertexShader, depthFragmentShader, depthAlphaTestVertexShader, depthAlphaTestFragmentShader, attributeLocationTable }, depthAlphaTest 둘은 alphaCutoff 를 준 그리기의 그림자 깊이)
 * @example <caption>머티리얼과 인스턴스 꼴로 지은 몸 프로그램을 직접 컴파일해 보기</caption>
 * import { composeToonProgramSources, ToonMaterial, ToonInstanceLayout } from "./vanilla.js";
 * const material = new ToonMaterial({ name: "sway", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition.x += instanceSway * vertex.localPosition.y; }" });
 * const instanceLayout = new ToonInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceSway", size: 1 }]);
 * const sources = composeToonProgramSources(material, instanceLayout);
 * const context = document.createElement("canvas").getContext("webgl2");
 * const shader = context.createShader(context.VERTEX_SHADER);
 * context.shaderSource(shader, sources.solidVertexShader);
 * context.compileShader(shader);
 * if (!context.getShaderParameter(shader, context.COMPILE_STATUS) || sources.attributeLocationTable.instanceSway !== 13) {
 * 	throw new Error(context.getShaderInfoLog(shader));
 * }
 * context.deleteShader(shader);
 */
export function composeToonProgramSources(material, instanceLayout, isAmbientOcclusion = false, colorSpace = readEngineColorSpace(), disabledFeatures = [], isMorphed = false, isLodFaded = false, enabledFeatures = [], outlineFeatures = [], depthFeatures = []) {
	const featureList = disabledFeatures;
	for (const feature of depthFeatures) {
		if (!TOON_DEPTH_FEATURE_LIST.includes(feature)) {
			throw new System.Error(`unknown toon shader depth feature: ${feature}`);
		}
	}
	for (const feature of outlineFeatures) {
		if (!TOON_OUTLINE_FEATURE_LIST.includes(feature)) {
			throw new System.Error(`unknown toon shader outline feature: ${feature}`);
		}
	}
	let fragmentDefines = isAmbientOcclusion ? "#define TOON_AMBIENT_OCCLUSION\n" : "";
	for (const feature of enabledFeatures) {
		if (!TOON_ADDED_FEATURE_LIST.includes(feature)) {
			throw new System.Error(`unknown toon shader added feature: ${feature}`);
		}
	}
	for (const feature of featureList) {
		// 더하는 갈래는 지울 글이 없다. (켜지 않으면 들어가지 않는다)
		if (TOON_ADDED_FEATURE_LIST.includes(feature)) {
			continue;
		}
		const defineName = TOON_FEATURE_DEFINE_TABLE[feature];
		if (defineName === undefined) {
			throw new System.Error(`unknown toon shader feature: ${feature}`);
		}
		fragmentDefines += `#define ${defineName}\n`;
	}
	// 더하는 갈래는 켠 것만 몸 머리와 본문에 넣는다. (없으면 머리와 본문 그대로)
	const addedFeatures = readActiveAddedFeatures(enabledFeatures, featureList).filter((feature) => feature !== "ambientOcclusionColor" || isAmbientOcclusion);
	const headFeatures = addedFeatures.includes("characterShadow") || addedFeatures.includes("shadowExtinction") ? addedFeatures.concat(TOON_SHADOW_REGION_FEATURE) : addedFeatures;
	const solidFragmentHead = addedFeatures.length > 0 ? insertAddedFeatures(SOLID_FRAGMENT_HEAD, headFeatures, TOON_ADDED_FEATURE_HEAD_GLSL_TABLE) : SOLID_FRAGMENT_HEAD;
	const fragmentHead = fragmentDefines !== "" ? solidFragmentHead.replace("#version 300 es\n", `#version 300 es\n${fragmentDefines}`) : solidFragmentHead;
	const vertexChunk = readMaterialChunk(material !== null ? material.getVertexChunk() : "", DEFAULT_VERTEX_CHUNK);
	// 표면의 자리와 UV 와 노멀은 전역 변수로 올린다. (조각이 표면을 베껴 쓰면 구조체 그대로, surfacefield.js)
	const materialChunks = [readMaterialChunk(material !== null ? material.getUniformChunk() : ""), readMaterialChunk(material !== null ? material.getSurfaceChunk() : "", DEFAULT_SURFACE_CHUNK), readMaterialChunk(material !== null ? material.getLightChunk() : "", DEFAULT_LIGHT_CHUNK)];
	const exactChunks = rewriteSurfaceChunks(materialChunks, "ToonSurface", "ToonLighting");
	const [uniformChunk, surfaceChunk, lightChunk] = exactChunks !== null ? exactChunks : materialChunks;
	const readSurfaceFragment = (fragmentShader) => exactChunks !== null ? liftSurfaceFields(fragmentShader, "ToonSurface") : fragmentShader;
	const instanceChunk = instanceLayout !== null ? instanceLayout.readDeclarationSource() : "";
	const vertexHead = VERTEX_HEAD_CHUNK + FRAME_BLOCK_CHUNK + VERTEX_COMMON_CHUNK + instanceChunk + insertInstanceMatrix(isMorphed ? TOON_MORPH_GLSL + MORPH_VERTEX_STRUCT_CHUNK : VERTEX_STRUCT_CHUNK, instanceLayout, INSTANCE_MATRIX_HEAD_ANCHOR, INSTANCE_MATRIX_TEXT, INSTANCE_MATRIX_POSITION) + vertexChunk;
	const attributeLocationTable = System.Object.assign({}, TOON_ATTRIBUTE_LOCATIONS);
	if (instanceLayout !== null) {
		for (const attribute of instanceLayout.getAttributes()) {
			if (attribute.location >= 0) {
				attributeLocationTable[attribute.name] = attribute.location;
			}
		}
	}
	// LOD 교차 페이드 칸은 조각 셰이더 넷에 디더를 넣는다. (아니면 넣기 전과 같은 글)
	const readFragment = (fragmentShader) => insertInstanceFade(isLodFaded ? insertLodFadeDither(fragmentShader) : fragmentShader, instanceLayout);
	const addedFragmentBody = addedFeatures.length > 0 ? insertAddedFeatures(SOLID_FRAGMENT_BODY, addedFeatures) : SOLID_FRAGMENT_BODY;
	// 뒷면을 그리는 몸은 모형 노멀을 읽는 자리마다 보이는 쪽으로 뒤집는다. (다른 갈래가 더한 자리까지)
	const solidFragmentBody = addedFeatures.includes("surfaceCoverage") ? addedFragmentBody.replaceAll("normalize(worldNormal)", "normalize(gl_FrontFacing ? worldNormal : -worldNormal)") : addedFragmentBody;
	// 바깥선 갈래는 켠 것만 바깥선 두 셰이더에 넣는다. (목록 차례로, 없으면 그대로)
	const outlineSources = insertOutlineFeatures(OUTLINE_VERTEX_BODY, OUTLINE_FRAGMENT_SHADER, TOON_OUTLINE_FEATURE_LIST.filter((feature) => outlineFeatures.includes(feature)));
	// 디졸브는 몸 정점 셰이더에도 모형의 처음 자리를 넘기는 글을 넣는다. (없으면 그대로)
	const dissolveVertexBody = addedFeatures.includes("dissolve") ? insertAddedFeatures(SOLID_VERTEX_BODY, addedFeatures, [TOON_DISSOLVE_VERTEX_GLSL]) : SOLID_VERTEX_BODY;
	// 캐릭터 그림자 칸은 몸 정점 셰이더에 그 칸의 자리를 내는 글을 넣는다. (없으면 그대로)
	const solidVertexBody = addedFeatures.includes("characterShadow") ? insertAddedFeatures(dissolveVertexBody, addedFeatures, TOON_CHARACTER_SHADOW_VERTEX_GLSL_TABLE) : dissolveVertexBody;
	// 그림자 깊이 갈래는 켠 것만 그림자 깊이와 알파 시험 그림자 깊이에 넣는다.
	const readDepthVertexBody = (vertexBody) => insertAddedFeatures(vertexBody, depthFeatures, TOON_DEPTH_VERTEX_GLSL_TABLE);
	const readDepthFragment = (fragmentShader, features) => insertAddedFeatures(fragmentShader, features, TOON_DEPTH_FRAGMENT_GLSL_TABLE);
	return {
		solidVertexShader: addColorSpaceDefine(vertexHead + solidVertexBody, colorSpace),
		solidFragmentShader: addColorSpaceDefine(readFragment(readSurfaceFragment(fragmentHead + uniformChunk + surfaceChunk + lightChunk + solidFragmentBody)), colorSpace),
		outlineVertexShader: addColorSpaceDefine(vertexHead + outlineSources.vertexBody, colorSpace),
		outlineFragmentShader: addColorSpaceDefine(readFragment(outlineSources.fragmentShader), colorSpace),
		depthVertexShader: addColorSpaceDefine(vertexHead + readDepthVertexBody(DEPTH_VERTEX_BODY), colorSpace),
		depthFragmentShader: addColorSpaceDefine(readFragment(readDepthFragment(DEPTH_FRAGMENT_SHADER, depthFeatures.filter((feature) => feature !== "uvMotion"))), colorSpace),
		depthAlphaTestVertexShader: addColorSpaceDefine(vertexHead + readDepthVertexBody(DEPTH_ALPHA_TEST_VERTEX_BODY), colorSpace),
		depthAlphaTestFragmentShader: addColorSpaceDefine(readFragment(readDepthFragment(DEPTH_ALPHA_TEST_FRAGMENT_SHADER, depthFeatures)), colorSpace),
		attributeLocationTable: attributeLocationTable,
	};
}

//==============================================================================
// 가짜 그림자와 화면 공간 앞머리 그림자의 소스 짓기. (그림자 깊이의 두 셰이더에 자리와 색을 넣는다)
// - LOD 교차 페이드 디더는 조각 셰이더의 main 앞에 이미 들어 있어 그대로 두고 색만 맨 끝에 넣는다.
// - 툰 셰이더의 그림자 깊이와 메시 꼴 셰이더(meshshaders.js)의 그림자 깊이가 같은 닻을 지녀 둘 다 받는다.
//==============================================================================
/**
 * @param { object } depthSources - 그림자 깊이의 { vertexShader, fragmentShader, attributeLocationTable }. (알파 시험이면 그것)
 * @param { string } pass - ShaderPass.fakeShadow 나 hairShadow.
 * @returns { object } { vertexShader, fragmentShader, attributeLocationTable }
 */
function composeDepthOverlaySources(depthSources, pass) {
	const vertexShader = depthSources.vertexShader;
	const fragmentShader = depthSources.fragmentShader;
	const mainIndex = vertexShader.lastIndexOf("void main() {\n");
	if (mainIndex < 0 || !vertexShader.includes(FAKE_SHADOW_POSITION_ANCHOR) || !fragmentShader.includes(FAKE_SHADOW_FRAGMENT_ANCHOR) || !fragmentShader.endsWith("}\n")) {
		throw new System.Error("depth shader has no anchor for the fake shadow");
	}
	const isHairShadow = pass === ShaderPass.hairShadow;
	return {
		vertexShader: vertexShader.slice(0, mainIndex) + (isHairShadow ? "" : "uniform vec3 fakeShadowShift;\n") + vertexShader.slice(mainIndex).replace(FAKE_SHADOW_POSITION_ANCHOR, () => (isHairShadow ? HAIR_SHADOW_POSITION_GLSL : FAKE_SHADOW_POSITION_GLSL)),
		fragmentShader: fragmentShader.slice(0, -2).replace(FAKE_SHADOW_FRAGMENT_ANCHOR, () => (isHairShadow ? HAIR_SHADOW_FRAGMENT_HEAD_GLSL : FAKE_SHADOW_FRAGMENT_HEAD_GLSL)) + (isHairShadow ? HAIR_SHADOW_FRAGMENT_END_GLSL : FAKE_SHADOW_FRAGMENT_END_GLSL),
		attributeLocationTable: depthSources.attributeLocationTable,
	};
}

// 메시 꼴 셰이더 → 그 알파 시험 그림자 깊이로 가짜 그림자와 앞머리 그림자를 짓는 셰이더. (readMeshOverlayShader)
const meshOverlayShaderTable = new System.WeakMap();

//==============================================================================
// 메시 꼴 셰이더의 가짜 그림자와 앞머리 그림자 셰이더. (셰이더마다 한 번 짓는다, 모음에 등록하지 않는다)
// - 알파 시험은 재질의 바탕색과 오파시티 텍스처를 읽어야 해서 그 셰이더의 그림자 깊이에 넣어 짓는다. (알파 시험이 없으면 툰 셰이더의 것을 같이 쓴다)
//==============================================================================
/**
 * @param { Shader } shader - 엔진의 메시 꼴 셰이더.
 * @returns { Shader } 두 패스만 내는 셰이더.
 */
function readMeshOverlayShader(shader) {
	let overlayShader = meshOverlayShaderTable.get(shader);
	if (overlayShader === undefined) {
		overlayShader = new Shader({
			name: `${shader.getName()}/shadowOverlay`,
			passList: [ShaderPass.fakeShadow, ShaderPass.hairShadow],
			composeSources: (request) => composeDepthOverlaySources(shader.readProgramSources(System.Object.assign({}, request, { pass: ShaderPass.shadowCaster })), request.pass),
		});
		meshOverlayShaderTable.set(shader, overlayShader);
	}
	return overlayShader;
}

//==============================================================================
// 알파 시험을 읽을 재질 텍스처의 키워드 비트. (메시 꼴 셰이더의 바탕색과 오파시티 텍스처)
//==============================================================================
/**
 * @param { Shader } shader - 엔진의 메시 꼴 셰이더.
 * @returns { number } 재질 낱말의 비트.
 */
function readMeshAlphaKeywordMask(shader) {
	// 피부의 머리카락은 정점 셰이더의 흔들림이 자리를 옮기니 그 갈래와 가닥 좌표 텍스처도 같이 든다. (그 키워드가 없는 셰이더는 0)
	return shader.readMaterialKeywordBit("baseTexture") | shader.readMaterialKeywordBit("opacityTexture") | shader.readMaterialKeywordBit("skinHair") | shader.readMaterialKeywordBit("skinLayerNormal");
}

//==============================================================================
// 가짜 그림자나 앞머리 그림자 프로그램의 소스 읽기. (readFakeShadowProgramSources 와 readHairShadowProgramSources 가 같이 쓴다)
//==============================================================================
/**
 * @param { string } pass - ShaderPass.fakeShadow 나 hairShadow.
 * @param { MaterialBase | null } material - 재질. (LitMaterial 과 UnlitMaterial 은 알파 시험이면 그 셰이더의 그림자 깊이에서 짓는다)
 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
 * @param { string } colorSpace - 색 공간.
 * @param { boolean } isMorphed - 모프 타깃을 쓰는 그리기인지.
 * @param { boolean } isLodFaded - LOD 교차 페이드 디더로 그리는 그리기인지.
 * @param { boolean } isAlphaTested - 알파 시험을 하는 그리기인지.
 * @param { boolean } isDissolved - 디졸브를 켠 그리기인지.
 * @returns { object } { vertexShader, fragmentShader, attributeLocationTable }
 */
function readDepthOverlaySources(pass, material, instanceLayout, colorSpace, isMorphed, isLodFaded, isAlphaTested, isDissolved) {
	const request = { pass: pass, material: material, instanceLayout: instanceLayout, materialKeywordMask: isDissolved ? TOON_DRAW_FEATURE_DISSOLVE : 0, sceneKeywordMask: 0, isMorphed: isMorphed === true, isLodFaded: isLodFaded === true, isAlphaTested: isAlphaTested === true, colorSpace: colorSpace };
	const meshShader = material !== null ? material.getShader() : null;
	if (meshShader !== null && request.isAlphaTested) {
		request.materialKeywordMask = (material.readKeywordList().reduce((mask, name) => mask | meshShader.readMaterialKeywordBit(name), 0) & readMeshAlphaKeywordMask(meshShader)) | (isDissolved ? meshShader.readMaterialKeywordBit("dissolve") : 0);
		return readMeshOverlayShader(meshShader).readProgramSources(request);
	}
	return TOON_SHADER.readProgramSources(request);
}

//==============================================================================
// 툰 셰이더의 패스 하나 소스 짓기. (TOON_SHADER 의 소스 짓기, Shader.readProgramSources 가 푼 요청)
// - 몸 패스는 두 마스크가 모든 갈래를 켰으면 기본 몸이고, 아니면 꺼진 갈래를 지운 몸이다. 바깥선과 그림자 깊이는 갈래를 지우지 않는다.
// - 더하는 갈래(shadeGrade, maximumBrightness, vertexShade, sunOverride, rampRowControl, matcapTransform, matcapNormalTexture, hatching, parallax, emissionAnimation, dissolve, characterShadow, shadowExtinction, surfaceCoverage, uvMotion)는 재질 낱말에, 빛 쪽 더하는 갈래(rampRows, specularRamp, rimShade, backlight, environmentDiffuse, lightProbeDiffuse, lightmapDiffuse, lightmapDirection, ambientOcclusionColor, rimLift)는 장면 낱말에 그 비트가 있을 때만 몸에 넣는다.
//   재질 낱말 -1(모든 키워드)은 기본 몸이라 넣지 않는다. 장면 낱말 -1 이면 빛 쪽 갈래를 넣지 않는다.
// - 바깥선 패스는 재질 낱말 자리를 바깥선 낱말로 읽는다. (1 굵기 텍스처, 2 색 텍스처, 4 바탕색 섞기, 8 디졸브, 16 꼭짓점 깊이 밀기, 32 텍스처 좌표의 움직임, -1 이나 0 이면 기본 바깥선)
// - 그림자 깊이와 깊이와 노멀 판과 가짜 그림자와 앞머리 그림자 패스는 재질 낱말의 디졸브 비트와, 알파 시험이면 텍스처 좌표 움직임 비트만 본다. (-1 이면 기본 깊이)
//==============================================================================
/**
 * @param { object } request - Shader.readProgramSources 가 푼 요청. ({ pass, material, instanceLayout, materialKeywordMask, sceneKeywordMask, isMorphed, isLodFaded, isAmbientOcclusion, isAlphaTested, colorSpace, indirectMode })
 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (모르는 패스면 null)
 */
function composeToonShaderSources(request) {
	const isDissolved = request.materialKeywordMask >= 0 && (request.materialKeywordMask & TOON_DRAW_FEATURE_DISSOLVE) !== 0;
	const isAlphaTestUvMoved = request.isAlphaTested === true && request.materialKeywordMask >= 0 && (request.materialKeywordMask & TOON_DRAW_FEATURE_UV_MOTION) !== 0;
	// 깊이와 노멀 판은 재질과 다른 키워드에 상관없는 선의 판 프로그램이다. (ScreenOutline 이 짓는 것, 모프면 모프 선의 판, 디졸브면 디졸브 선의 판)
	if (request.pass === ShaderPass.depthNormals) {
		return readDepthNormalsProgramSources(request.isMorphed, isDissolved, false, request.isAlphaTested === true, false, false, isAlphaTestUvMoved);
	}
	const isVariant = request.pass === ShaderPass.forward && !TOON_SHADER.isFullKeywordMask(request.materialKeywordMask, request.sceneKeywordMask);
	const disabledFeatures = isVariant ? TOON_SHADER.readDisabledKeywordList(request.materialKeywordMask, request.sceneKeywordMask) : [];
	const colorSpace = request.colorSpace !== undefined ? request.colorSpace : readEngineColorSpace();
	const isAddedFeatureRequested = (feature) => {
		const drawBit = TOON_DRAW_FEATURE_BIT_TABLE[feature];
		if (drawBit !== undefined) {
			return (request.materialKeywordMask & drawBit) !== 0;
		}
		return request.sceneKeywordMask >= 0 && (request.sceneKeywordMask & TOON_LIGHT_FEATURE_BIT_TABLE[feature]) !== 0;
	};
	const enabledFeatures = request.pass === ShaderPass.forward && request.materialKeywordMask >= 0 ? TOON_ADDED_FEATURE_LIST.filter(isAddedFeatureRequested) : [];
	// 바깥선 패스는 재질 낱말 자리에 바깥선 낱말을 받는다. (0 보다 크면 그 비트의 바깥선 갈래를 넣는다)
	const outlineFeatures = request.pass === ShaderPass.outline && request.materialKeywordMask > 0 ? TOON_OUTLINE_FEATURE_LIST.filter((feature) => (request.materialKeywordMask & TOON_OUTLINE_FEATURE_BIT_TABLE[feature]) !== 0) : [];
	const isDepthPass = request.pass === ShaderPass.shadowCaster || request.pass === ShaderPass.fakeShadow || request.pass === ShaderPass.hairShadow;
	const depthFeatures = isDepthPass ? TOON_DEPTH_FEATURE_LIST.filter((feature) => (feature === "uvMotion" ? isAlphaTestUvMoved : isDissolved)) : [];
	const sources = composeToonProgramSources(request.material, request.instanceLayout, request.isAmbientOcclusion, colorSpace, disabledFeatures, request.isMorphed, request.isLodFaded, enabledFeatures, outlineFeatures, depthFeatures);
	switch (request.pass) {
		case ShaderPass.forward: {
			return { vertexShader: sources.solidVertexShader, fragmentShader: sources.solidFragmentShader, attributeLocationTable: sources.attributeLocationTable };
		}
		case ShaderPass.outline: {
			return { vertexShader: sources.outlineVertexShader, fragmentShader: sources.outlineFragmentShader, attributeLocationTable: sources.attributeLocationTable };
		}
		case ShaderPass.shadowCaster:
		case ShaderPass.fakeShadow:
		case ShaderPass.hairShadow: {
			const depthSources = { vertexShader: request.isAlphaTested ? sources.depthAlphaTestVertexShader : sources.depthVertexShader, fragmentShader: request.isAlphaTested ? sources.depthAlphaTestFragmentShader : sources.depthFragmentShader, attributeLocationTable: sources.attributeLocationTable };
			return request.pass === ShaderPass.shadowCaster ? depthSources : composeDepthOverlaySources(depthSources, request.pass);
		}
		default: {
			return null;
		}
	}
}


//==============================================================================
// 껍데기 바깥선에 곱할 해의 색 읽기. (유니티 툰 셰이더 바깥선과 같이 세기가 1 이상이면 세기로 나눈다, 세기는 0.299 R + 0.587 G + 0.114 B)
//==============================================================================
/**
 * @param { Array<number> } sunColor - 해의 선형 색.
 * @returns { Array<number> } 곱할 선형 색.
 */
function readOutlineLightColor(sunColor) {
	const intensity = 0.299 * sunColor[0] + 0.587 * sunColor[1] + 0.114 * sunColor[2];
	return intensity < 1 ? sunColor.slice() : [sunColor[0] / intensity, sunColor[1] / intensity, sunColor[2] / intensity];
}

//==============================================================================
// 빛 색 쓰기 몫을 섞은 바깥선 빛 색. (몸 셰이더의 mix(vec3(1.0), 빛 색, 몫) 과 같은 셈)
// - 몫이 1 이면 readOutlineLightColor 그대로, 0 이면 흰색이다.
//==============================================================================
/**
 * @param { Array<number> } sunColor - 해의 색. ([r, g, b], 선형)
 * @param { number } usageAmount - 바깥선 빛 색 쓰기 몫. (0 ~ 1)
 * @returns { Array<number> } 바깥선이 받는 빛 색. ([r, g, b])
 */
function readOutlineLightColorWithUsage(sunColor, usageAmount) {
	if (usageAmount <= 0) {
		return WHITE_COLOR;
	}
	const lightColor = readOutlineLightColor(sunColor);
	if (usageAmount >= 1) {
		return lightColor;
	}
	return [1 - usageAmount + lightColor[0] * usageAmount, 1 - usageAmount + lightColor[1] * usageAmount, 1 - usageAmount + lightColor[2] * usageAmount];
}

//==============================================================================
// 평면에 비친 행렬 짓기. (평면 위 한 점과 노멀, 평면 거울의 모형이나 보기 행렬에 곱한다)
// - 비친 행렬로 그리면 감기가 뒤집힌다. ToonRenderer 는 모형 행렬의 행렬식이 음수면 스스로 앞면을 뒤집는다. (options.isMirrored 로 정할 수도 있다)
//==============================================================================
/**
 * @param { Array<number> | Vector3 } planePoint - 평면 위 한 점. ([x, y, z] 나 Vector3)
 * @param { Array<number> | Vector3 } planeNormal - 평면의 노멀. ([x, y, z] 나 Vector3, 길이는 상관없다)
 * @returns { Matrix4 } 평면에 비친 행렬.
 * @example <caption>바닥 거울에 비친 모습을 어둡게 그리기</caption>
 * import { ToonRenderer, MeshBuilder, createSphereGeometry, createReflectionMatrix, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.4, 24, 16), Matrix4.createIdentity(), "#e0a060", { hasOutline: true });
 * const mesh = renderer.createMesh(builder.readArrays());
 * const modelMatrix = Matrix4.createTranslation(0, 0.6, 0);
 * const mirroredMatrix = createReflectionMatrix([0, 0, 0], [0, 1, 0]);
 * mirroredMatrix.multiply(modelMatrix);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.5, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, mirroredMatrix, { colorScale: 0.4, hasOutline: false });
 * renderer.drawMesh(mesh, modelMatrix);
 * renderer.endFrame();
 */
export function createReflectionMatrix(planePoint, planeNormal) {
	planePoint = Vector3.from(planePoint).toArray();
	planeNormal = Vector3.from(planeNormal).toArray();
	const length = readHypot(planeNormal[0], planeNormal[1], planeNormal[2]);
	const normalX = length > 0 ? planeNormal[0] / length : 0;
	const normalY = length > 0 ? planeNormal[1] / length : 1;
	const normalZ = length > 0 ? planeNormal[2] / length : 0;
	const distance = normalX * planePoint[0] + normalY * planePoint[1] + normalZ * planePoint[2];
	const matrix = Matrix4.createIdentity();
	const elements = matrix.getElements();
	elements[0] = 1 - 2 * normalX * normalX;
	elements[1] = -2 * normalX * normalY;
	elements[2] = -2 * normalX * normalZ;
	elements[4] = -2 * normalY * normalX;
	elements[5] = 1 - 2 * normalY * normalY;
	elements[6] = -2 * normalY * normalZ;
	elements[8] = -2 * normalZ * normalX;
	elements[9] = -2 * normalZ * normalY;
	elements[10] = 1 - 2 * normalZ * normalZ;
	elements[12] = 2 * distance * normalX;
	elements[13] = 2 * distance * normalY;
	elements[14] = 2 * distance * normalZ;
	return matrix;
}


//==============================================================================
// 켜진 비트 수.
//==============================================================================
/**
 * @param { number } value - 0 이상의 정수. (32 비트 안)
 * @returns { number } 켜진 비트 수.
 */
function readBitCount(value) {
	let count = 0;
	for (let rest = value; rest !== 0; rest &= rest - 1) {
		count += 1;
	}
	return count;
}

//==============================================================================
// 받을 해 그림자의 칸 하나 짓기. (장면 칸과 캐릭터 칸이 같은 꼴, 값은 writeShadowRegionInput 이 채운다)
//==============================================================================
/**
 * @returns { object } { lightViewProjectionMatrix, lightBasis, resolution, depthBias, normalBias, bias, biasRadius, lightAngularRadius, filterSettings, filterSettingsFilter, depthRange }
 */
function createShadowRegionInput() {
	return { lightViewProjectionMatrix: null, lightBasis: null, resolution: 0, depthBias: 0, normalBias: 0, bias: [0, 0, 0, 0], biasRadius: 0, lightAngularRadius: undefined, filterSettings: [0, 0, 0, 0], filterSettingsFilter: null, depthRange: 0 };
}

//==============================================================================
// 받을 해 그림자의 칸 하나에 판의 값 쓰기. (치우침과 거르기 값은 비워 두어 다음에 읽을 때 다시 셈한다, readShadowInputBias, readShadowInputFilterSettings)
//==============================================================================
/**
 * @param { object } regionInput - createShadowRegionInput 의 칸.
 * @param { object } shadowMap - ShadowMap.
 * @param { object } receivedLight - 그 칸의 받는 빛. (ShadowMap.getReceivedLight, getReceivedCharacterLight)
 * @param { number } resolution - 그 칸 한 변의 텍셀 수.
 */
function writeShadowRegionInput(regionInput, shadowMap, receivedLight, resolution) {
	regionInput.lightViewProjectionMatrix = receivedLight.lightViewProjectionMatrix;
	regionInput.lightBasis = receivedLight.lightBasis;
	regionInput.resolution = resolution;
	regionInput.depthBias = shadowMap.getDepthBias();
	regionInput.normalBias = shadowMap.getNormalBias();
	regionInput.biasRadius = 0;
	regionInput.lightAngularRadius = shadowMap.getLightAngularRadius();
	regionInput.filterSettingsFilter = null;
	regionInput.depthRange = readShadowDepthRange(receivedLight.lightViewProjectionMatrix.getElements());
}

//==============================================================================
// 구가 절두체 안에 드는지. (extractFrustumPlanes 의 면 여섯)
//==============================================================================
/**
 * @param { Array<Array<number>> } frustumPlanes - extractFrustumPlanes 의 결과.
 * @param { Array<number> } sphere - [x, y, z, 반지름].
 * @returns { boolean } 절두체 안에 들거나 걸치면 true.
 * @example <caption>카메라 앞뒤의 구 가르기</caption>
 * import { extractFrustumPlanes, isSphereInFrustum, Matrix4, Vector3 } from "./vanilla.js";
 * const viewProjectionMatrix = Matrix4.createPerspective(0.8, 1, 0.1, 50);
 * viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
 * const planes = extractFrustumPlanes(viewProjectionMatrix);
 * if (!isSphereInFrustum(planes, [0, 0, 0, 1]) || isSphereInFrustum(planes, [0, 0, 20, 1])) {
 * 	throw new Error("unexpected culling");
 * }
 */
export function isSphereInFrustum(frustumPlanes, sphere) {
	for (let planeIndex = 0; planeIndex < frustumPlanes.length; ++planeIndex) {
		const plane = frustumPlanes[planeIndex];
		if (plane[0] * sphere[0] + plane[1] * sphere[1] + plane[2] * sphere[2] + plane[3] < -sphere[3]) {
			return false;
		}
	}
	return true;
}



//==============================================================================
// 전역 상수 목록. (재질 블록)
// - 몸 프로그램의 재질 값(틴트, 빛남, 텍스처 쓰기, 무늬 옮김, 반사 세기 같은 것)은 std140 유니폼 블록 ToonDrawMaterial 하나에 담는다. (유니티 SRP Batcher 의 UnityPerMaterial 꼴)
//   값이 같은 블록은 하나만 지어 두고(GPU 버퍼) 그리기마다 bindBufferBase 하나로 고른다. 바뀐 값은 새 블록을 지어 올린다. (그리기마다 유니폼 스물을 올리지 않는다)
// - float 자리는 셰이더의 블록 선언 차례와 같다. (vec4 여섯, vec3 셋 + float 셋, vec2 + float 둘, float 넷, vec4 여덟 = 76)
// - 블록을 늘릴 때는 셰이더 블록 끝(hairHighlightSettings 뒤)에 vec4 칸을 더하고 Renderer3D 의 MATERIAL_BLOCK_ROW_COUNT 를 그만큼 올린 뒤 writeMaterialBlockValues 에 그 칸을 쓴다.
//   새 몸 기능은 그 값을 읽는 셈과 같은 걸음에서 칸을 더한다. (읽지 않는 칸을 미리 두면 블록마다 올리고 견주는 값만 는다, 기능 갈래를 켜는 값은 TOON_MATERIAL_BLOCK_FEATURE_INDICES 에도 적는다)
//   hairHighlightSettings.z (74) 는 머리카락 하이라이트 이동 배다. (0 이면 끔, hairShiftTexture 는 1)
//   normalSettings.w (47) 는 그늘 경계 옮김 세기(shadeGradeStrength), hairHighlightSettings.w (75) 는 밝기 천장(maximumBrightness)이다. (0 이면 끔, 더하는 갈래만 읽는다)
//   블록 선언은 모든 몸 프로그램의 글이라 칸을 더하면 끈 그리기의 프로그램 글도 바뀐다. 더하는 갈래는 비어 있던 이 두 칸을 써 블록 선언과 크기가 그대로다.
//   빈 칸이 다 차서 vertexShade 와 sunOverride 는 블록이 아니라 켠 몸에만 선언하는 기본 블록 유니폼(vertexShadeSettings vec4, sunDirectionOverride vec3)을 그리기마다 올린다. (끈 몸의 글이 그대로다)
//   (std140 에서 vec4 는 채움이 없어 float 자리가 칸 x 4 그대로다, 시험은 크기를 링크한 프로그램에서 읽는다)
//==============================================================================
// - 바깥선 껍데기 프로그램의 값(선 색, 굵기 배, 깊이 밀기, 빛 색, 알파)도 같은 꼴의 블록 ToonDrawOutline 에 담는다. (vec4, vec3 + float, float 셋 = 12)
//   바깥선 갈래 프로그램은 그 뒤 vec4 셋(outlineSettings, outlineUvTransform, outlineBaseTint)을 더 읽는다. (11 자리는 std140 채움, 모두 24, TOON_OUTLINE_BLOCK_FIELDS_GLSL)
const MATERIAL_BLOCK_NAME = "ToonDrawMaterial";
const OUTLINE_BLOCK_NAME = "ToonDrawOutline";
const OUTLINE_BLOCK_BINDING = 1;
const OUTLINE_BLOCK_FLOAT_COUNT = 24; // 기본 바깥선이 읽는 앞 12 와 바깥선 갈래가 읽는 vec4 셋. (기본 바깥선의 블록 선언은 12 그대로, 큰 버퍼를 묶어도 된다)
const FRAME_BLOCK_NAME = "ToonFrame"; // 프레임 블록. (FRAME_BLOCK_CHUNK)
const MESH_MATERIAL_BLOCK_NAME = "MeshDrawMaterial"; // 셰이더를 든 재질의 재질 블록. (meshshaders.js, 바인딩은 MATERIAL_BLOCK_BINDING)
const BATCH_SLOT_MESH_LIMIT = 8; // 묶음 자리마다 버텍스 어레이를 지어 둘 모형 수. (넘으면 그 자리의 것을 모두 지우고 다시)
const DRAW_PART_OUTLINE = 1; // drawWithCount 가 그릴 것: 바깥선 껍데기.
const DRAW_PART_BODY = 2; // 몸.
const DRAW_PART_ALL = 3;
const DRAW_PART_FAKE_SHADOW = 4; // 가짜 그림자. (drawMeshFakeShadow)
const WHITE_COLOR = System.Object.freeze([1, 1, 1, 1]);
const BLACK_COLOR = System.Object.freeze([0, 0, 0]);
const IDENTITY_UV_TRANSFORM = System.Object.freeze([0, 0, 1, 1]);
const HATCHING_LEVELS = System.Object.freeze([0.75, 0.5, 0.25, 0]); // 해칭 분포 곡선의 R, G, B, A 자리 기본값. (언리얼 툰 프로필의 분포 곡선)
const ZERO_SCROLL = System.Object.freeze([0, 0]); // 빛남 UV 흐름 기본값.
const FAKE_SHADOW_COLOR = System.Object.freeze([0.8, 0.7, 0.75]); // 가짜 그림자가 곱하는 색 기본값. (sRGB)
const FAKE_SHADOW_OFFSET = 0.02; // 가짜 그림자를 미는 거리 기본값. (월드)
const FAKE_SHADOW_DIRECTION = System.Object.freeze([0, 0, 0]); // 해가 나아가는 쪽에 더할 방향 기본값.
const FAKE_SHADOW_SUN_DIRECTION = [0, -1, 0]; // 가짜 그림자가 밀 방향 칸. (그리기마다 다시 쓴다)
// 앞머리 그림자를 그리는 걸음. (beginHairShadowDraws)
export const HAIR_SHADOW_DRAW_COVER = 0; // 화면 공간 길: 받는 것을 덮어 그린다. (머리카락 깊이 판을 읽는다)
export const HAIR_SHADOW_DRAW_MARK = 1; // 메시 길: 받는 것의 보이는 화소에 스텐실의 맨 위 비트를 적는다. (색은 쓰지 않는다)
export const HAIR_SHADOW_DRAW_CAST = 2; // 메시 길: 머리카락을 밀어 적힌 화소에만 색을 곱하고 그 비트를 지운다. (겹쳐도 한 번만)
const HAIR_SHADOW_CAST_STENCIL = new StencilState({ reference: HAIR_SHADOW_STENCIL_BIT, compare: CompareFunction.equal, passOperation: StencilOperation.zero, readMask: HAIR_SHADOW_STENCIL_BIT, writeMask: HAIR_SHADOW_STENCIL_BIT });
// 받는 것을 다시 그릴 때 깊이를 당기는 값. (기울기 배와 깊이 판의 칸 수, 몸과 셰이더가 달라 생기는 끝자리 차이만 넘는다)
const HAIR_SHADOW_POLYGON_OFFSET_FACTOR = -0.1;
const HAIR_SHADOW_POLYGON_OFFSET_UNITS = -8;
const FACE_FORWARD = System.Object.freeze([0, 0, 1]); // 얼굴 그림자 맵의 머리 앞 기본값. (월드)
const FACE_RIGHT = System.Object.freeze([1, 0, 0]); // 얼굴 그림자 맵의 머리 오른쪽 기본값. (월드)
const HAIR_HIGHLIGHT_SECONDARY_COLOR = System.Object.freeze([1, 0.9, 0.8]); // 머리카락 둘째 겹 하이라이트 색 기본값. (sRGB)
const IDENTITY_ELEMENTS = new Matrix4().getElements(); // 인스턴스 버퍼 그리기의 모형 행렬. (단위 행렬, 고치지 않는다, 그리기마다 짓지 않게)
const INSTANCE_BUFFER_SPHERE = [0, 0, 0, 0]; // 인스턴스 버퍼 거르기의 경계 구 칸. (다시 쓴다)
const POINT_LIGHT_SPHERE = [0, 0, 0, 0]; // 점광을 고를 물체의 경계 구. (렌더 원점을 뺀 자리, 다시 쓴다)
const POINT_LIGHT_LIST_VALUES = [0, 0, 0, 0]; // 보통 그리기의 빛 번호 목록 칸. (다시 쓴다)
const POINT_LIGHT_CELL_VALUE_COUNT = 5; // 뿌리기의 칸 하나의 수 개수. (구의 가운데 셋, 반지름, 인스턴스 수, 고른 쪽은 번호 넷과 인스턴스 수)
const PLACED_POINT_LIGHTS = new System.Int32Array(TOON_MAXIMUM_POINT_LIGHTS); // 고른 점광을 여덟 칸 유니폼에 놓을 자리. (다시 쓴다)
const PROBE_SPHERE = [0, 0, 0, 0]; // 프로브를 고를 물체의 월드 경계 구. (다시 쓴다)
const PROBE_SELECTION = { first: null, second: null }; // 고른 반사 프로브. (다시 쓴다)
const PROBE_FEATURES = { isLightProbe: false, isReflectionProbe: false, isBlending: false, isLightmap: false }; // 이번 그리기가 받는 프로브. (다시 쓴다)
const DEFAULT_LIGHTMAP_SCALE_OFFSET = System.Object.freeze([1, 1, 0, 0]); // 그리기 꼴에 lightmapScaleOffset 이 없을 때. (라이트맵 한 장을 통째로)
const BAKED_POINT_LIGHT_MASK = 255; // 구운 빛의 비트 가운데 점광 여덟.
const PROBE_BATCH_KEY_SCALE = 1048576; // 자동 인스턴싱 열쇠에서 앞 프로브 번호의 자리.
const SUN_OVERRIDE_DIRECTION = [0, -1, 0]; // 해 방향 덮기의 월드 방향 칸. (그리기마다 다시 쓴다, writeSunOverrideDirection)
const TOON_MATERIAL_BLOCK_FEATURE_INDICES = [[24], [25], [26], [28], [20], [42], [44], [46], [48], [50], [59], [63, 67], [74], [], [47], [75], [], [], [], [], [], [], [], [], [], [], [], []]; // 그리기 갈래마다 재질 블록에서 갈래를 켜는 float 자리. (TOON_DRAW_FEATURE_LIST 차례, 셰이더의 TOON_USES_* 가 읽는 값, 품질 덜기가 지운 갈래는 0 으로 둔다)
export const EMPTY_DRAWABLE_OPTIONS_LIST = System.Object.freeze([]); // 드로어블마다의 꼴을 주지 않은 스킨 모형 그리기의 목록.
export const EMPTY_OPTIONS = System.Object.freeze({}); // 꼴을 주지 않은 그리기의 꼴. (그리기마다 새 빈 객체를 짓지 않아 렌더러가 기억한 푼 칸을 같이 쓴다)


//==============================================================================
// 재질 블록 값 쓰기. (그리기 꼴을 ToonDrawMaterial 의 float 76 으로 푼다, 기본값은 drawMesh 머리말과 같다)
//==============================================================================
/**
 * @param { Float32Array } values - 쓸 칸. (MATERIAL_BLOCK_FLOAT_COUNT)
 * @param { object } options - 그리기 꼴.
 */
function writeMaterialBlockValues(values, options) {
	const tintColor = options.tintColor !== undefined ? options.tintColor : WHITE_COLOR;
	const emissiveColor = options.emissiveColor !== undefined ? options.emissiveColor : BLACK_COLOR;
	const uvTransform = options.uvTransform !== undefined ? options.uvTransform : IDENTITY_UV_TRANSFORM;
	const decalUvTransform = options.decalUvTransform !== undefined ? options.decalUvTransform : IDENTITY_UV_TRANSFORM;
	const decalColor = options.decalColor !== undefined ? options.decalColor : WHITE_COLOR;
	const angelRingColor = options.angelRingColor !== undefined ? options.angelRingColor : WHITE_COLOR;
	values[0] = tintColor[0];
	values[1] = tintColor[1];
	values[2] = tintColor[2];
	values[3] = tintColor[3];
	values[4] = emissiveColor[0];
	values[5] = emissiveColor[1];
	values[6] = emissiveColor[2];
	values[7] = options.emissiveIntensity !== undefined ? options.emissiveIntensity : 1;
	values[8] = uvTransform[0];
	values[9] = uvTransform[1];
	values[10] = uvTransform[2];
	values[11] = uvTransform[3];
	values[12] = decalUvTransform[0];
	values[13] = decalUvTransform[1];
	values[14] = decalUvTransform[2];
	values[15] = decalUvTransform[3];
	values[16] = decalColor[0];
	values[17] = decalColor[1];
	values[18] = decalColor[2];
	values[19] = options.decalEmission !== undefined ? options.decalEmission : 0;
	values[20] = isTextureGiven(options.angelRingTexture) ? 1 : 0;
	values[21] = options.angelRingOffsetU !== undefined ? options.angelRingOffsetU : 0;
	values[22] = options.angelRingOffsetV !== undefined ? options.angelRingOffsetV : 0.3;
	values[23] = options.isAngelRingAlpha === true ? 1 : 0;
	values[24] = isTextureGiven(options.baseColorTexture) ? 1 : 0;
	values[25] = isTextureGiven(options.emissiveTexture) ? 1 : 0;
	values[26] = isTextureGiven(options.decalTexture) ? 1 : 0;
	values[27] = options.tintAmount !== undefined && options.tintAmount !== null ? System.Math.max(0, System.Math.min(1, options.tintAmount)) : -1;
	values[28] = isTextureGiven(options.matcapTexture) ? 1 : 0;
	values[29] = options.matcapStrength !== undefined ? options.matcapStrength : 1;
	values[30] = options.matcapBlend === ToonMatcapBlend.add ? 1 : 0;
	values[31] = options.alpha !== undefined ? options.alpha : 1;
	values[32] = angelRingColor[0];
	values[33] = angelRingColor[1];
	values[34] = angelRingColor[2];
	values[35] = options.glowScale !== undefined ? options.glowScale : 1;
	values[36] = options.specularScale !== undefined ? System.Math.max(0, options.specularScale) : 1;
	values[37] = options.rimScale !== undefined ? System.Math.max(0, options.rimScale) : 1;
	values[38] = options.colorScale !== undefined ? options.colorScale : 1;
	values[39] = options.softEdge !== undefined ? options.softEdge : 0;
	values[40] = options.alphaCutoff !== undefined ? options.alphaCutoff : 0;
	values[41] = options.blendMode !== undefined && options.blendMode !== ToonBlendMode.alpha ? 1 : 0;
	values[42] = options.receivesShadow !== false ? 1 : 0;
	values[43] = options.shadeOffset !== undefined ? options.shadeOffset : 0;
	values[44] = isTextureGiven(options.normalTexture) ? (isTwoChannelTexture(options.normalTexture) ? 2 : 1) : 0;
	values[45] = options.normalScale !== undefined ? options.normalScale : 1;
	values[46] = options.boxProjectionScale !== undefined ? System.Math.max(0, options.boxProjectionScale) : 0;
	values[47] = readShadeGradeStrength(options);
	values[48] = isTextureGiven(options.maskTexture) ? 1 : 0;
	values[49] = options.minimumBrightness !== undefined ? System.Math.max(0, options.minimumBrightness) : 0;
	values[50] = isTextureGiven(options.shadeColorTexture) ? 1 : 0;
	values[51] = options.shadeColorBlend === ToonShadeColorBlend.replace ? 1 : 0;
	writeUnitVector(values, 52, options.faceForward !== undefined ? options.faceForward : FACE_FORWARD, FACE_FORWARD);
	values[55] = options.faceShadowSoftness !== undefined ? System.Math.max(0.0001, options.faceShadowSoftness) : 0.02;
	writeUnitVector(values, 56, options.faceRight !== undefined ? options.faceRight : FACE_RIGHT, FACE_RIGHT);
	values[59] = isTextureGiven(options.faceShadowTexture) ? 1 : 0;
	const hairHighlightColor = options.hairHighlightColor !== undefined ? options.hairHighlightColor : WHITE_COLOR;
	const hairHighlightSecondaryColor = options.hairHighlightSecondaryColor !== undefined ? options.hairHighlightSecondaryColor : HAIR_HIGHLIGHT_SECONDARY_COLOR;
	const isHairHighlighted = isHairHighlightGiven(options);
	values[60] = hairHighlightColor[0];
	values[61] = hairHighlightColor[1];
	values[62] = hairHighlightColor[2];
	values[63] = options.hairHighlightStrength !== undefined ? System.Math.max(0, options.hairHighlightStrength) : 0;
	values[64] = hairHighlightSecondaryColor[0];
	values[65] = hairHighlightSecondaryColor[1];
	values[66] = hairHighlightSecondaryColor[2];
	values[67] = options.hairHighlightSecondaryStrength !== undefined ? System.Math.max(0, options.hairHighlightSecondaryStrength) : 0;
	values[68] = options.hairHighlightExponent !== undefined ? System.Math.max(0.0001, options.hairHighlightExponent) : 80;
	values[69] = options.hairHighlightShift !== undefined ? options.hairHighlightShift : 0.1;
	values[70] = options.hairHighlightSecondaryExponent !== undefined ? System.Math.max(0.0001, options.hairHighlightSecondaryExponent) : 20;
	values[71] = options.hairHighlightSecondaryShift !== undefined ? options.hairHighlightSecondaryShift : -0.1;
	values[72] = options.hairHighlightFeather !== undefined ? System.Math.max(0.0001, options.hairHighlightFeather) : 0.1;
	values[73] = options.hairTangentAxis === "u" ? 1 : 0;
	values[74] = isHairHighlighted ? readHairShiftScale(options) : 0;
	values[75] = readMaximumBrightness(options);
}

//==============================================================================
// 단위 벡터 쓰기. (길이로 나눠 재질 블록 칸 셋에 쓴다, 길이가 0 이면 기본 방향)
//==============================================================================
/**
 * @param { Float32Array } values - 쓸 칸.
 * @param { number } offset - 첫 자리.
 * @param { Array<number> } vector - 방향. ([x, y, z])
 * @param { Array<number> } fallback - 길이가 0 일 때 쓸 단위 방향. ([x, y, z])
 */
function writeUnitVector(values, offset, vector, fallback) {
	const length = System.Math.sqrt(vector[0] * vector[0] + vector[1] * vector[1] + vector[2] * vector[2]);
	const source = length > 0 ? vector : fallback;
	const scale = length > 0 ? 1 / length : 1;
	values[offset] = source[0] * scale;
	values[offset + 1] = source[1] * scale;
	values[offset + 2] = source[2] * scale;
}

//==============================================================================
// 머리카락 하이라이트를 켰는지. (두 겹의 세기 가운데 하나라도 0 보다 크면 참)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { boolean } 켰으면 참.
 */
function isHairHighlightGiven(options) {
	return (options.hairHighlightStrength !== undefined && options.hairHighlightStrength > 0) || (options.hairHighlightSecondaryStrength !== undefined && options.hairHighlightSecondaryStrength > 0);
}

//==============================================================================
// 텍스처를 주었는지. (undefined 와 null 은 안 줌)
//==============================================================================
/**
 * @param { WebGLTexture | null | undefined } texture - 텍스처.
 * @returns { boolean } 주었으면 참.
 */
function isTextureGiven(texture) {
	return texture !== undefined && texture !== null;
}

//==============================================================================
// 컨트롤 텍스처 고르기. (controlTexture 를 주었으면 그것, 아니면 hairShiftTexture, 둘 다 없으면 null)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { WebGLTexture | null } 컨트롤 텍스처 유닛에 묶을 텍스처.
 */
function readControlTexture(options) {
	if (isTextureGiven(options.controlTexture)) {
		return options.controlTexture;
	}
	return isTextureGiven(options.hairShiftTexture) ? options.hairShiftTexture : null;
}

//==============================================================================
// 머리카락 하이라이트 이동 배. (컨트롤 텍스처 R 잡음에 곱하는 값, 0 이면 끔)
// - controlTexture 를 주었으면 hairShiftScale (기본 0), 아니면 hairShiftTexture 를 주었을 때 1, 둘 다 없으면 0 이다.
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 이동 배.
 */
function readHairShiftScale(options) {
	if (isTextureGiven(options.controlTexture)) {
		const hairShiftScale = options.hairShiftScale;
		return typeof hairShiftScale === "number" && System.Number.isFinite(hairShiftScale) ? hairShiftScale : 0;
	}
	return isTextureGiven(options.hairShiftTexture) ? 1 : 0;
}

//==============================================================================
// 그늘 경계 옮김 세기. (마스크 텍스처 A 의 (A x 2 - 1) 에 곱해 빛을 받는 몫에 더하는 값, 0 이면 끔)
// - maskTexture 를 주고 shadeGradeStrength 가 0 보다 큰 수일 때 그 값, 아니면 0 이다. (0 이하, 수가 아닌 값은 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 세기.
 */
function readShadeGradeStrength(options) {
	const shadeGradeStrength = options.shadeGradeStrength;
	return isTextureGiven(options.maskTexture) && typeof shadeGradeStrength === "number" && System.Number.isFinite(shadeGradeStrength) && shadeGradeStrength > 0 ? shadeGradeStrength : 0;
}

//==============================================================================
// 밝기 천장. (확산 몫을 바탕색 x 이 값 위로 올리지 않는다, 0 이면 끔)
// - maximumBrightness 가 0 보다 큰 수일 때 그 값, 아니면 0 이다. (0 이하, 수가 아닌 값은 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 천장.
 */
function readMaximumBrightness(options) {
	const maximumBrightness = options.maximumBrightness;
	return typeof maximumBrightness === "number" && System.Number.isFinite(maximumBrightness) && maximumBrightness > 0 ? maximumBrightness : 0;
}

//==============================================================================
// 꼭짓점 무늬 칸 채널 번호. (ToonVertexDetailChannel 의 x, y, z, w 면 0 ~ 3, 아니면 -1)
//==============================================================================
/**
 * @param { string | null | undefined } channel - 채널 이름.
 * @returns { number } 채널 번호.
 */
function readVertexDetailChannelIndex(channel) {
	switch (channel) {
		case ToonVertexDetailChannel.x:
			return 0;
		case ToonVertexDetailChannel.y:
			return 1;
		case ToonVertexDetailChannel.z:
			return 2;
		case ToonVertexDetailChannel.w:
			return 3;
		default:
			return -1;
	}
}

//==============================================================================
// 꼭짓점 그늘 문턱 배. (유한한 수면 그 값, 아니면 기본 1)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 문턱 배.
 */
function readVertexShadeOffsetScale(options) {
	const scale = options.vertexShadeOffsetScale;
	return typeof scale === "number" && System.Number.isFinite(scale) ? scale : 1;
}

//==============================================================================
// 꼭짓점 그늘 문턱 채널. (vertexShadeOffsetChannel 이 채널이고 문턱 배가 0 이 아니면 0 ~ 3, 아니면 -1 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 채널 번호.
 */
function readVertexShadeOffsetChannel(options) {
	return readVertexShadeOffsetScale(options) !== 0 ? readVertexDetailChannelIndex(options.vertexShadeOffsetChannel) : -1;
}

//==============================================================================
// 꼭짓점 확산 세기. (유한한 수면 0 ~ 1 로 자른 값, 아니면 기본 1)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 확산 세기.
 */
function readVertexDiffuseStrength(options) {
	const strength = options.vertexDiffuseStrength;
	return typeof strength === "number" && System.Number.isFinite(strength) ? System.Math.min(1, System.Math.max(0, strength)) : 1;
}

//==============================================================================
// 꼭짓점 확산 세기 채널. (vertexDiffuseChannel 이 채널이고 확산 세기가 0 보다 크면 0 ~ 3, 아니면 -1 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 채널 번호.
 */
function readVertexDiffuseChannel(options) {
	return readVertexDiffuseStrength(options) > 0 ? readVertexDetailChannelIndex(options.vertexDiffuseChannel) : -1;
}

//==============================================================================
// 해 방향 덮기의 방향. (sunDirectionOverride 가 유한한 수 셋이고 길이가 0 보다 크면 그 배열, 아니면 null 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { ArrayLike<number> | null } [x, y, z] 나 null.
 */
function readSunDirectionOverride(options) {
	const direction = options.sunDirectionOverride;
	if (direction === undefined || direction === null || direction.length < 3) {
		return null;
	}
	const x = direction[0];
	const y = direction[1];
	const z = direction[2];
	if (!System.Number.isFinite(x) || !System.Number.isFinite(y) || !System.Number.isFinite(z) || x * x + y * y + z * z <= 0) {
		return null;
	}
	return direction;
}

//==============================================================================
// 해 방향 덮기의 공간. (ToonSunDirectionSpace 의 값이면 그것, 아니면 기본 object)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { string } ToonSunDirectionSpace 값.
 */
function readSunDirectionSpace(options) {
	const space = options.sunDirectionSpace;
	return space === ToonSunDirectionSpace.view || space === ToonSunDirectionSpace.world ? space : ToonSunDirectionSpace.object;
}

//==============================================================================
// 해 방향 덮기의 월드 방향 셈. (빛이 나아가는 쪽, 길이 1)
// - 준 방향 d 를 공간대로 월드로 옮긴다: object 는 모형 행렬의 3x3 x d, view 는 보기 돌림의 전치 x d, world 는 d 그대로.
// - replace 는 옮긴 방향을 정규화한 것, add 는 장면 해 방향(길이 1)에 옮긴 방향을 더해 정규화한 것이다. (준 길이가 덧셈의 무게, object 면 모형 행렬의 크기도 곱해진다)
// - 셈한 길이가 0 이면(add 로 장면 해와 정확히 맞섬) 장면 해 방향이다.
//==============================================================================
/**
 * @param { ArrayLike<number> } direction - 준 방향. ([x, y, z])
 * @param { string } space - ToonSunDirectionSpace 값.
 * @param { string } blend - ToonSunDirectionBlend 값.
 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16. (열 차례)
 * @param { ArrayLike<number> } viewRotationElements - 보기 돌림의 수 9. (열 차례, 행이 오른쪽, 위, 뒤)
 * @param { ArrayLike<number> } sunDirection - 장면 해 방향. ([x, y, z], 빛이 나아가는 쪽)
 * @param { Array<number> } target - 쓸 칸. ([x, y, z])
 * @returns { Array<number> } target.
 */
function writeSunOverrideDirection(direction, space, blend, modelElements, viewRotationElements, sunDirection, target) {
	const x = direction[0];
	const y = direction[1];
	const z = direction[2];
	let worldX = x;
	let worldY = y;
	let worldZ = z;
	if (space === ToonSunDirectionSpace.object) {
		worldX = modelElements[0] * x + modelElements[4] * y + modelElements[8] * z;
		worldY = modelElements[1] * x + modelElements[5] * y + modelElements[9] * z;
		worldZ = modelElements[2] * x + modelElements[6] * y + modelElements[10] * z;
	}
	else if (space === ToonSunDirectionSpace.view) {
		worldX = viewRotationElements[0] * x + viewRotationElements[1] * y + viewRotationElements[2] * z;
		worldY = viewRotationElements[3] * x + viewRotationElements[4] * y + viewRotationElements[5] * z;
		worldZ = viewRotationElements[6] * x + viewRotationElements[7] * y + viewRotationElements[8] * z;
	}
	const sunLength = readHypot(sunDirection[0], sunDirection[1], sunDirection[2]);
	if (blend === ToonSunDirectionBlend.add && sunLength > 0) {
		worldX += sunDirection[0] / sunLength;
		worldY += sunDirection[1] / sunLength;
		worldZ += sunDirection[2] / sunLength;
	}
	const worldLength = readHypot(worldX, worldY, worldZ);
	if (worldLength > 0.000001) {
		target[0] = worldX / worldLength;
		target[1] = worldY / worldLength;
		target[2] = worldZ / worldLength;
	}
	else {
		target[0] = sunLength > 0 ? sunDirection[0] / sunLength : 0;
		target[1] = sunLength > 0 ? sunDirection[1] / sunLength : -1;
		target[2] = sunLength > 0 ? sunDirection[2] / sunLength : 0;
	}
	return target;
}

//==============================================================================
// 전역 상수 목록. (그리기 꼴을 푼 칸, Renderer3D.readDrawEntry)
// - 그리기마다 꼴 객체의 칸을 이름으로 찾아 읽지 않게 한 번 풀어 번호로 읽는 배열에 둔다. (그리기 줄도 같이 읽는다)
//==============================================================================
export const DRAW_STATE_MATERIAL = 0; // 재질(ToonMaterial 이나 MaterialBase 를 상속한 것)이나 null. (Renderer3D 의 푼 칸과 같은 자리)
export const DRAW_STATE_JOINT_MATRICES = 1; // Float32Array 나 null.
export const DRAW_STATE_INDEX_START = 2; // 꼴의 indexStart. (없으면 0)
export const DRAW_STATE_INDEX_COUNT = 3; // 꼴의 indexCount. (없거나 0 이하면 -1)
const DRAW_STATE_OUTLINE_INDEX_START = 4;
const DRAW_STATE_OUTLINE_INDEX_COUNT = 5;
export const DRAW_STATE_IS_MIRRORED = 6; // -1 행렬로 가림, 1 뒤집음, 0 안 뒤집음.
const DRAW_STATE_ON_BEFORE_DRAW = 7; // 함수나 null.
export const DRAW_STATE_IS_TRANSPARENT = 8; // alpha 나 틴트 알파가 1 보다 작거나 섞는 방식이 곧은 알파가 아님.
const DRAW_STATE_ALPHA = 9;
const DRAW_STATE_BLEND_MODE = 10;
export const DRAW_STATE_HAS_OUTLINE = 11; // hasOutline 이 false 가 아님.
export const DRAW_STATE_IS_BODY_DRAWN = 12; // isBodyDrawn 이 false 가 아님.
export const DRAW_STATE_LIGHT_SET = 13; // ToonLightSet 이나 null.
export const DRAW_STATE_BASE_COLOR_TEXTURE = 14; // 텍스처 다섯. (없으면 null)
const DRAW_STATE_EMISSIVE_TEXTURE = 15;
const DRAW_STATE_DECAL_TEXTURE = 16;
const DRAW_STATE_MATCAP_TEXTURE = 17;
const DRAW_STATE_ANGEL_RING_TEXTURE = 18;
const DRAW_STATE_TEXTURES = 19; // { 유니폼 이름: 텍스처 } 이나 null. (안은 그리기마다 읽는다)
const DRAW_STATE_OUTLINE_COLOR = 20; // 꼴의 outlineColor 나 null.
const DRAW_STATE_OUTLINE_WIDTH_SCALE = 21;
const DRAW_STATE_OUTLINE_OFFSET_Z = 22;
const DRAW_STATE_PREMULTIPLIED_OUTPUT = 23;
export const DRAW_STATE_IS_CULLED = 24; // isCulled 가 false 가 아님.
export const DRAW_STATE_CASTS_SHADOW = 25; // castsShadow 가 false 가 아님.
export const DRAW_STATE_LINE_ID = 26; // 수면 그 번호, 아니면 null.
export const DRAW_STATE_GROUP = 27; // group 이나 null.
export const DRAW_STATE_IS_DEPTH_PREPASSED = 28;
const DRAW_STATE_FEATURE_BITS = 29; // 그리기 꼴이 정하는 몸 기능 갈래 비트. (텍스처 다섯, 그림자 받기)
const DRAW_STATE_NORMAL_TEXTURE = 30;
const DRAW_STATE_BOX_PROJECTION_SCALE = 31;
const DRAW_STATE_MASK_TEXTURE = 32;
const DRAW_STATE_SHADE_COLOR_TEXTURE = 33;
const DRAW_STATE_FACE_SHADOW_TEXTURE = 34;
const DRAW_STATE_CONTROL_TEXTURE = 35; // 컨트롤 텍스처. (controlTexture 나 hairShiftTexture, 머리카락 하이라이트 이동이나 G 로 램프 줄 고르기, B 로 시차 높이, A 로 디졸브 마스크를 쓰는 그리기만, 아니면 null)
const DRAW_STATE_IS_HAIR_HIGHLIGHTED = 36;
export const DRAW_STATE_IS_DRAWN_AFTER_POST_PROCESS = 37; // isDrawnAfterPostProcess 가 true. (그리기 줄이 후처리 뒤 그리기 자리로 보낸다)
export const DRAW_STATE_MORPH_WEIGHTS = 38; // 꼴의 morphWeights 나 null. (null 이면 모형의 기본 가중치)
export const DRAW_STATE_ALPHA_CUTOFF = 39; // 꼴의 alphaCutoff. (없으면 0, 0 보다 크면 그림자 깊이도 알파 시험 프로그램으로 그린다)
export const DRAW_STATE_LOD_FADE = 40; // 꼴의 lodFade. (-1 ~ 1, 없거나 수가 아니면 1, 1 보다 작으면 LOD 교차 페이드 디더 칸으로 그린다)
const DRAW_STATE_VERTEX_SHADE_OFFSET_CHANNEL = 41; // 꼭짓점 그늘 문턱 채널. (0 ~ 3 은 무늬 칸 x ~ w, 끄면 -1, readVertexShadeOffsetChannel)
const DRAW_STATE_VERTEX_SHADE_OFFSET_SCALE = 42; // 꼭짓점 그늘 문턱 배. (기본 1)
const DRAW_STATE_VERTEX_DIFFUSE_CHANNEL = 43; // 꼭짓점 확산 세기 채널. (끄면 -1, readVertexDiffuseChannel)
const DRAW_STATE_VERTEX_DIFFUSE_STRENGTH = 44; // 꼭짓점 확산 세기. (0 ~ 1, 기본 1)
const DRAW_STATE_SUN_DIRECTION_OVERRIDE = 45; // 꼴의 sunDirectionOverride 나 null. (수가 아니거나 길이가 0 이면 null)
const DRAW_STATE_SUN_DIRECTION_SPACE = 46; // ToonSunDirectionSpace 값. (기본 object)
const DRAW_STATE_SUN_DIRECTION_BLEND = 47; // ToonSunDirectionBlend 값. (기본 replace)
const DRAW_STATE_RAMP_ROW = 48; // 램프 텍스처의 확산 줄. (0 이상의 정수, 기본 0, readRampRow, 셰이더가 확산 줄 수 - 1 로 막는다)
const DRAW_STATE_SPECULAR_RAMP_OFFSET_STRENGTH = 49; // 반사 램프 좌표 옮김 세기. (기본 0, readSpecularRampOffsetStrength)
const DRAW_STATE_MATCAP_BLUR = 50; // 매트캡 흐림. (밉 단계, 0 이상, 기본 0, readMatcapBlur)
const DRAW_STATE_MATCAP_UV_SCALE = 51; // 매트캡 UV 배. (0 보다 큰 수, 기본 1, readMatcapUvScale)
const DRAW_STATE_MATCAP_UV_ROTATION = 52; // 매트캡 UV 돌림. (라디안, 기본 0)
const DRAW_STATE_IS_MATCAP_ROLL_STABILIZED = 53; // 매트캡을 카메라 기울임만큼 되돌려 읽는지. (기본 false)
const DRAW_STATE_IS_MATCAP_MASK_INVERTED = 54; // 매트캡 마스크를 뒤집는지. (기본 false)
const DRAW_STATE_MATCAP_NORMAL_TEXTURE = 55; // 매트캡 전용 노멀 맵. (매트캡 텍스처와 같이 준 그리기만, 아니면 null)
const DRAW_STATE_MATCAP_NORMAL_SCALE = 56; // 매트캡 전용 노멀 맵의 xy 배. (기본 1)
const DRAW_STATE_MATCAP_NORMAL_UV_TRANSFORM = 57; // 매트캡 전용 노멀 맵의 UV 옮김 [u, v, u 배, v 배]. (기본 [0, 0, 1, 1])
const DRAW_STATE_HATCHING_TEXTURE = 58; // 해칭 무늬 텍스처. (세기가 0 보다 큰 그리기만, 아니면 null)
const DRAW_STATE_HATCHING_SCALE = 59; // 해칭 무늬의 UV 배. (기본 1, readHatchingScale)
const DRAW_STATE_HATCHING_STRENGTH = 60; // 해칭 세기. (0 ~ 1, 기본 1, readHatchingStrength)
const DRAW_STATE_HATCHING_LEVELS = 61; // 해칭 분포 곡선의 R, G, B, A 자리. (기본 [0.75, 0.5, 0.25, 0])
const DRAW_STATE_PARALLAX_SCALE = 62; // 시차 배. (기본 0 이면 끔, readParallaxScale)
const DRAW_STATE_PARALLAX_OFFSET = 63; // 시차 기준 높이. (기본 0.5)
const DRAW_STATE_IS_PARALLAX_HEIGHT_FROM_CONTROL = 64; // 시차 높이를 컨트롤 텍스처 B 에서 읽는지. (isParallaxHeightFromControl 이 true 고 controlTexture 를 준 그리기만)
const DRAW_STATE_EMISSION_SCROLL = 65; // 빛남 UV 의 초당 흐름 [u, v]. (기본 [0, 0])
const DRAW_STATE_EMISSION_ROTATION_SPEED = 66; // 빛남 UV 의 초당 돌림. (라디안, 기본 0)
const DRAW_STATE_IS_EMISSION_PING_PONG = 67; // 빛남 UV 애니메이션을 왕복하는지. (기본 false)
const DRAW_STATE_EMISSION_COLOR_SHIFT = 68; // 빛남 시간 색. (sRGB [r, g, b], 기본 [1, 1, 1])
const DRAW_STATE_EMISSION_COLOR_SHIFT_SPEED = 69; // 빛남 시간 색의 초당 라디안. (기본 0 이면 끔)
const DRAW_STATE_EMISSION_VIEW_SHIFT = 70; // 빛남 시점 색. (sRGB [r, g, b], 기본 [1, 1, 1])
const DRAW_STATE_EMISSION_VIEW_SHIFT_AMOUNT = 71; // 빛남 시점 색의 몫. (0 ~ 1, 기본 0 이면 끔)
const DRAW_STATE_OUTLINE_VERTEX_DEPTH_SCALE = 72; // 껍데기 꼭짓점 깊이 밀기 배. (기본 1, 0 이면 끔, 유한하지 않으면 1)
const DRAW_STATE_OUTLINE_WIDTH_TEXTURE = 73; // 바깥선 굵기 텍스처. (준 그리기만, 아니면 null)
const DRAW_STATE_OUTLINE_COLOR_TEXTURE = 74; // 바깥선 색 텍스처. (준 그리기만, 아니면 null)
const DRAW_STATE_OUTLINE_BASE_COLOR_BLEND = 75; // 바깥선 바탕색 섞기 몫. (0 ~ 1, 기본 0 이면 끔)
const DRAW_STATE_OUTLINE_BASE_COLOR_MODE = 76; // ToonOutlineBaseColorMode 값. (기본 multiply)
const DRAW_STATE_OUTLINE_BASE_COLOR_SCALE = 77; // 바깥선 바탕색 배. (0 이상, 기본 1, replace 꼴만 쓴다)
const DRAW_STATE_OUTLINE_FEATURE_BITS = 78; // 그리기 꼴이 정하는 바깥선 낱말. (굵기 텍스처, 색 텍스처, 바탕색 섞기, 꼭짓점 깊이 밀기는 모형의 껍데기 깊이 밀기가 있을 때 그리기마다 더한다)
export const DRAW_STATE_DISSOLVE_MODE = 79; // 디졸브 모드 번호. (0 끔, 1 마스크, 2 텍스처 좌표, 3 모형 자리, readDissolveModeIndex)
export const DRAW_STATE_DISSOLVE_AMOUNT = 80; // 디졸브 진행. (0 ~ 1, 모드를 껐으면 0, 0 보다 크면 디졸브 갈래로 그린다, readDissolveAmount)
const DRAW_STATE_DISSOLVE_EDGE_WIDTH = 81; // 아래는 꼴의 값 그대로다. (자동 인스턴싱이 견주는 칸, 유니폼 값은 writeDissolveUniformValues 가 꼴에서 푼다, 모드를 껐으면 null)
const DRAW_STATE_DISSOLVE_FEATHER = 82;
const DRAW_STATE_DISSOLVE_COLOR = 83;
const DRAW_STATE_DISSOLVE_EMISSION = 84;
const DRAW_STATE_DISSOLVE_ORIGIN = 85;
const DRAW_STATE_DISSOLVE_DIRECTION = 86;
const DRAW_STATE_DISSOLVE_NOISE_STRENGTH = 87;
const DRAW_STATE_DISSOLVE_NOISE_SCALE = 88;
export const DRAW_STATE_CASTS_CHARACTER_SHADOW = 89; // castsCharacterShadow 가 true. (캐릭터 그림자 칸에 드리움)
const DRAW_STATE_RECEIVES_CHARACTER_SHADOW = 90; // receivesCharacterShadow 가 true. (캐릭터 그림자 칸까지 받음)
const DRAW_STATE_SHADOW_EXTINCTION = 91; // 그림자 꿰뚫음 계수. (1 / 월드 거리, 0 이상, 기본 0 이면 끔, readShadowExtinction)
const DRAW_STATE_STENCIL_OPERATION_BITS = 92; // 스텐실 견주기와 연산. (꼴의 stencilState, 없으면 재질의 것, readStencilOperationBits, 스텐실을 쓰지 않으면 -1)
const DRAW_STATE_STENCIL_VALUE_BITS = 93; // 스텐실 기준값과 두 마스크. (readStencilValueBits)
export const DRAW_STATE_DEPTH_COMPARE = 94; // 깊이 비교 번호. (꼴의 depthCompare, 없으면 재질의 것, readCompareFunctionIndex, 기본 lessEqual 3)
const DRAW_STATE_DEPTH_WRITE = 95; // 꼴의 depthWrite. (1 켬, 0 끔, 주지 않으면 -1)
export const DRAW_STATE_RENDER_QUEUE = 96; // 꼴의 renderQueue. (0 ~ 5000, 주지 않으면 -1, 재질 값보다 먼저다)
export const DRAW_STATE_IS_FAKE_SHADOW = 97; // isFakeShadow 가 true. (몸과 바깥선 대신 가짜 그림자를 그린다, 그리기 줄은 비치는 것으로 다룬다)
export const DRAW_STATE_IS_HAIR_SHADOW_CASTER = 98; // isHairShadowCaster 가 true. (앞머리 그림자를 드리운다, 그리기 줄이 읽는다)
export const DRAW_STATE_RECEIVES_HAIR_SHADOW = 99; // receivesHairShadow 가 true. (앞머리 그림자를 받는다, 그리기 줄이 읽는다)
export const DRAW_STATE_CULL_MODE = 100; // 면 버리기. (CullMode, 꼴의 cullMode, 없으면 재질의 것, readDrawCullMode)
const DRAW_STATE_IS_ALPHA_IGNORED = 101; // isAlphaIgnored 가 true. (알파 시험을 하거나 섞는 방식을 정한 그리기는 읽는다, writeDrawState 와 writeMeshMaterialState)
export const DRAW_STATE_UV_MOTION = 102; // 텍스처 좌표의 움직임. (꼴의 uvMotion 그대로, 주지 않았으면 null, 유니폼 값은 writeUvMotionUniformValues 가 푼다)
const DRAW_STATE_COUNT = 103;
const DISSOLVE_UNIFORM_VALUES = new System.Float64Array(DISSOLVE_UNIFORM_FLOAT_COUNT); // 디졸브 유니폼 값 칸. (그리기마다 다시 쓴다)
const UV_MOTION_VALUES = new System.Float64Array(UV_MOTION_FLOAT_COUNT); // 텍스처 좌표 움직임의 유니폼 값 칸. (그리기마다 다시 쓴다)

//==============================================================================
// 자동 인스턴싱으로 묶을 수 있는 푼 칸인지. (그리기 줄이 같은 모형, 같은 재질 블록의 이어진 것을 drawMeshBatch 한 번으로 그린다)
// - 선 번호, 묶음, 깊이 먼저, 그림자와 앞머리 그림자 드리우기와 받기, 거르기 말고 모든 칸이 같아야 한다. (거르기는 그리기 줄이 하나씩 먼저 한다)
// - 모프 가중치, 그리기 앞 함수가 있거나 비치는 것, 모형 공간 해 방향 덮기는 묶지 않는다. (그리기마다 다를 수 있다) 뼈대 행렬은 같은 배열일 때만 묶는다. (같은 모형 인스턴스를 여러 자리에, 모두 같은 자세)
//   모프 가중치를 주지 않은 그리기는 같은 모형의 기본 가중치로 그리니 묶는다. (인스턴스가 모두 같은 표정)
//==============================================================================
/**
 * @param { Array<any> } state - readDrawEntry 의 푼 칸.
 * @param { Array<any> } other - 견줄 푼 칸.
 * @returns { boolean } 묶을 수 있으면 true.
 */
export function isSameBatchState(state, other) {
	// 모형 공간 해 방향 덮기는 그리기마다 모형 행렬로 셈하니 묶지 않는다. (묶으면 첫 모형의 행렬로 모두 그린다)
	const isObjectSunOverride = state[DRAW_STATE_SUN_DIRECTION_OVERRIDE] !== null && state[DRAW_STATE_SUN_DIRECTION_SPACE] === ToonSunDirectionSpace.object;
	if (state === other) {
		return state[DRAW_STATE_MORPH_WEIGHTS] === null && state[DRAW_STATE_ON_BEFORE_DRAW] === null && !state[DRAW_STATE_IS_TRANSPARENT] && !isObjectSunOverride;
	}
	if (state[DRAW_STATE_MORPH_WEIGHTS] !== null || state[DRAW_STATE_ON_BEFORE_DRAW] !== null || state[DRAW_STATE_IS_TRANSPARENT] || isObjectSunOverride) {
		return false;
	}
	for (let index = 0; index < DRAW_STATE_COUNT; ++index) {
		if (index === DRAW_STATE_LINE_ID || index === DRAW_STATE_GROUP || index === DRAW_STATE_IS_DEPTH_PREPASSED || index === DRAW_STATE_CASTS_SHADOW || index === DRAW_STATE_CASTS_CHARACTER_SHADOW || index === DRAW_STATE_IS_CULLED || index === DRAW_STATE_IS_HAIR_SHADOW_CASTER || index === DRAW_STATE_RECEIVES_HAIR_SHADOW) {
			continue;
		}
		if (state[index] !== other[index]) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 그리기 꼴 풀기. (칸마다 한 번 읽어 DRAW_STATE_ 자리에 둔다, 기본값은 drawMesh 머리말과 같다)
//==============================================================================
/**
 * @param { Array<any> } state - 쓸 칸. (DRAW_STATE_COUNT)
 * @param { object } options - 그리기 꼴.
 */
function writeDrawState(state, options) {
	const readTexture = (texture) => {
		return texture !== undefined ? texture : null;
	};
	const tintColor = options.tintColor !== undefined ? options.tintColor : WHITE_COLOR;
	const alpha = options.alpha !== undefined ? options.alpha : 1;
	const blendMode = options.blendMode !== undefined ? options.blendMode : ToonBlendMode.alpha;
	const indexCount = options.indexCount;
	const outlineIndexCount = options.outlineIndexCount;
	const isMirrored = options.isMirrored;
	const onBeforeDraw = options.onBeforeDraw;
	const textures = options.textures;
	const outlineColor = options.outlineColor;
	const outlineWidthScale = options.outlineWidthScale;
	const lineId = options.lineId;
	const group = options.group;
	writeRenderState(state, options);
	state[DRAW_STATE_MATERIAL] = options.material !== undefined ? options.material : null; // Renderer3D.writeDrawEntryState 와 같은 자리.
	state[DRAW_STATE_JOINT_MATRICES] = options.jointMatrices !== undefined ? options.jointMatrices : null;
	state[DRAW_STATE_INDEX_START] = options.indexStart !== undefined ? options.indexStart : 0;
	state[DRAW_STATE_INDEX_COUNT] = indexCount !== undefined && indexCount > 0 ? indexCount : -1;
	state[DRAW_STATE_OUTLINE_INDEX_START] = options.outlineIndexStart !== undefined ? options.outlineIndexStart : 0;
	state[DRAW_STATE_OUTLINE_INDEX_COUNT] = outlineIndexCount !== undefined && outlineIndexCount > 0 ? outlineIndexCount : -1;
	state[DRAW_STATE_IS_MIRRORED] = isMirrored !== undefined ? (isMirrored === true ? 1 : 0) : -1;
	state[DRAW_STATE_ON_BEFORE_DRAW] = typeof onBeforeDraw === "function" ? onBeforeDraw : null;
	state[DRAW_STATE_IS_TRANSPARENT] = alpha < 1 || tintColor[3] < 1 || blendMode !== ToonBlendMode.alpha;
	state[DRAW_STATE_ALPHA] = alpha;
	state[DRAW_STATE_BLEND_MODE] = blendMode;
	state[DRAW_STATE_HAS_OUTLINE] = options.hasOutline !== false && options.isShadowOnly !== true;
	state[DRAW_STATE_IS_BODY_DRAWN] = options.isBodyDrawn !== false && options.isShadowOnly !== true;
	state[DRAW_STATE_LIGHT_SET] = options.lightSet !== undefined && options.lightSet !== null ? options.lightSet : null;
	state[DRAW_STATE_BASE_COLOR_TEXTURE] = readTexture(options.baseColorTexture);
	state[DRAW_STATE_EMISSIVE_TEXTURE] = readTexture(options.emissiveTexture);
	state[DRAW_STATE_DECAL_TEXTURE] = readTexture(options.decalTexture);
	state[DRAW_STATE_MATCAP_TEXTURE] = readTexture(options.matcapTexture);
	state[DRAW_STATE_ANGEL_RING_TEXTURE] = readTexture(options.angelRingTexture);
	state[DRAW_STATE_TEXTURES] = textures !== undefined && textures !== null ? textures : null;
	state[DRAW_STATE_OUTLINE_COLOR] = outlineColor !== undefined && outlineColor !== null ? outlineColor : null;
	state[DRAW_STATE_OUTLINE_WIDTH_SCALE] = outlineWidthScale !== undefined ? System.Math.max(0, outlineWidthScale) : 1;
	state[DRAW_STATE_OUTLINE_OFFSET_Z] = options.outlineOffsetZ !== undefined ? options.outlineOffsetZ : 0;
	const outlineVertexDepthScale = options.outlineVertexDepthScale;
	state[DRAW_STATE_OUTLINE_VERTEX_DEPTH_SCALE] = typeof outlineVertexDepthScale === "number" && System.Number.isFinite(outlineVertexDepthScale) ? outlineVertexDepthScale : 1;
	state[DRAW_STATE_OUTLINE_WIDTH_TEXTURE] = isTextureGiven(options.outlineWidthTexture) ? options.outlineWidthTexture : null;
	state[DRAW_STATE_OUTLINE_COLOR_TEXTURE] = isTextureGiven(options.outlineColorTexture) ? options.outlineColorTexture : null;
	const outlineBaseColorBlend = options.outlineBaseColorBlend;
	state[DRAW_STATE_OUTLINE_BASE_COLOR_BLEND] = typeof outlineBaseColorBlend === "number" && System.Number.isFinite(outlineBaseColorBlend) ? System.Math.max(0, System.Math.min(1, outlineBaseColorBlend)) : 0;
	state[DRAW_STATE_OUTLINE_BASE_COLOR_MODE] = options.outlineBaseColorMode === ToonOutlineBaseColorMode.replace ? ToonOutlineBaseColorMode.replace : ToonOutlineBaseColorMode.multiply;
	const outlineBaseColorScale = options.outlineBaseColorScale;
	state[DRAW_STATE_OUTLINE_BASE_COLOR_SCALE] = typeof outlineBaseColorScale === "number" && System.Number.isFinite(outlineBaseColorScale) ? System.Math.max(0, outlineBaseColorScale) : 1;
	state[DRAW_STATE_OUTLINE_FEATURE_BITS] = (state[DRAW_STATE_OUTLINE_WIDTH_TEXTURE] !== null ? TOON_OUTLINE_FEATURE_WIDTH_TEXTURE : 0) | (state[DRAW_STATE_OUTLINE_COLOR_TEXTURE] !== null ? TOON_OUTLINE_FEATURE_COLOR_TEXTURE : 0) | (state[DRAW_STATE_OUTLINE_BASE_COLOR_BLEND] > 0 ? TOON_OUTLINE_FEATURE_BASE_COLOR : 0);
	state[DRAW_STATE_PREMULTIPLIED_OUTPUT] = blendMode !== ToonBlendMode.alpha ? 1 : 0;
	state[DRAW_STATE_IS_CULLED] = options.isCulled !== false;
	state[DRAW_STATE_CASTS_SHADOW] = options.castsShadow !== false;
	state[DRAW_STATE_CASTS_CHARACTER_SHADOW] = options.castsCharacterShadow === true;
	state[DRAW_STATE_RECEIVES_CHARACTER_SHADOW] = options.receivesCharacterShadow === true;
	state[DRAW_STATE_SHADOW_EXTINCTION] = readShadowExtinction(options, state[DRAW_STATE_MATERIAL]);
	state[DRAW_STATE_LINE_ID] = typeof lineId === "number" ? lineId : null;
	state[DRAW_STATE_GROUP] = group !== undefined && group !== null ? group : null;
	state[DRAW_STATE_IS_DEPTH_PREPASSED] = options.isDepthPrepassed === true;
	state[DRAW_STATE_IS_DRAWN_AFTER_POST_PROCESS] = options.isDrawnAfterPostProcess === true;
	state[DRAW_STATE_NORMAL_TEXTURE] = readTexture(options.normalTexture);
	state[DRAW_STATE_BOX_PROJECTION_SCALE] = options.boxProjectionScale !== undefined && options.boxProjectionScale > 0 ? options.boxProjectionScale : 0;
	state[DRAW_STATE_MASK_TEXTURE] = readTexture(options.maskTexture);
	state[DRAW_STATE_SHADE_COLOR_TEXTURE] = readTexture(options.shadeColorTexture);
	state[DRAW_STATE_FACE_SHADOW_TEXTURE] = readTexture(options.faceShadowTexture);
	state[DRAW_STATE_IS_HAIR_HIGHLIGHTED] = isHairHighlightGiven(options);
	// 컨트롤 텍스처는 머리카락 이동(R)이나 램프 줄 고르기(G), 시차 높이(B), 디졸브 마스크(A)를 쓰는 그리기만 묶는다. (모두 같은 유닛)
	const controlTexture = readControlTexture(options);
	const isHairShifted = controlTexture !== null && state[DRAW_STATE_IS_HAIR_HIGHLIGHTED] && readHairShiftScale(options) !== 0;
	const isRampRowControlled = options.rampRowFromControl === true && isTextureGiven(options.controlTexture);
	state[DRAW_STATE_PARALLAX_SCALE] = readParallaxScale(options);
	state[DRAW_STATE_PARALLAX_OFFSET] = typeof options.parallaxOffset === "number" && System.Number.isFinite(options.parallaxOffset) ? options.parallaxOffset : 0.5;
	state[DRAW_STATE_IS_PARALLAX_HEIGHT_FROM_CONTROL] = state[DRAW_STATE_PARALLAX_SCALE] !== 0 && options.isParallaxHeightFromControl === true && isTextureGiven(options.controlTexture);
	state[DRAW_STATE_CONTROL_TEXTURE] = isHairShifted || isRampRowControlled || state[DRAW_STATE_IS_PARALLAX_HEIGHT_FROM_CONTROL] || readDissolveMaskTexture(options) !== null ? controlTexture : null;
	// 디졸브. (모드를 끈 그리기는 나머지 칸을 비워 자동 인스턴싱이 갈리지 않게)
	const dissolveModeIndex = readDissolveModeIndex(options);
	const isDissolveModeGiven = dissolveModeIndex !== 0;
	state[DRAW_STATE_DISSOLVE_MODE] = dissolveModeIndex;
	state[DRAW_STATE_DISSOLVE_AMOUNT] = readDissolveAmount(options);
	state[DRAW_STATE_DISSOLVE_EDGE_WIDTH] = isDissolveModeGiven ? options.dissolveEdgeWidth : null;
	state[DRAW_STATE_DISSOLVE_FEATHER] = isDissolveModeGiven ? options.dissolveFeather : null;
	state[DRAW_STATE_DISSOLVE_COLOR] = isDissolveModeGiven ? options.dissolveColor : null;
	state[DRAW_STATE_DISSOLVE_EMISSION] = isDissolveModeGiven ? options.dissolveEmission : null;
	state[DRAW_STATE_DISSOLVE_ORIGIN] = isDissolveModeGiven ? options.dissolveOrigin : null;
	state[DRAW_STATE_DISSOLVE_DIRECTION] = isDissolveModeGiven ? options.dissolveDirection : null;
	state[DRAW_STATE_DISSOLVE_NOISE_STRENGTH] = isDissolveModeGiven ? options.dissolveNoiseStrength : null;
	state[DRAW_STATE_DISSOLVE_NOISE_SCALE] = isDissolveModeGiven ? options.dissolveNoiseScale : null;
	if (state[DRAW_STATE_DISSOLVE_AMOUNT] > 0) {
		state[DRAW_STATE_OUTLINE_FEATURE_BITS] |= TOON_OUTLINE_FEATURE_DISSOLVE;
	}
	state[DRAW_STATE_UV_MOTION] = readUvMotion(options);
	if (state[DRAW_STATE_UV_MOTION] !== null && (state[DRAW_STATE_OUTLINE_FEATURE_BITS] & (TOON_OUTLINE_FEATURE_WIDTH_TEXTURE | TOON_OUTLINE_FEATURE_COLOR_TEXTURE | TOON_OUTLINE_FEATURE_BASE_COLOR)) !== 0) {
		state[DRAW_STATE_OUTLINE_FEATURE_BITS] |= TOON_OUTLINE_FEATURE_UV_MOTION;
	}
	state[DRAW_STATE_RAMP_ROW] = readRampRow(options);
	state[DRAW_STATE_SPECULAR_RAMP_OFFSET_STRENGTH] = readSpecularRampOffsetStrength(options);
	state[DRAW_STATE_MATCAP_BLUR] = readMatcapBlur(options);
	state[DRAW_STATE_MATCAP_UV_SCALE] = readMatcapUvScale(options);
	state[DRAW_STATE_MATCAP_UV_ROTATION] = typeof options.matcapUvRotation === "number" && System.Number.isFinite(options.matcapUvRotation) ? options.matcapUvRotation : 0;
	state[DRAW_STATE_IS_MATCAP_ROLL_STABILIZED] = options.isMatcapRollStabilized === true;
	state[DRAW_STATE_IS_MATCAP_MASK_INVERTED] = options.isMatcapMaskInverted === true;
	state[DRAW_STATE_MATCAP_NORMAL_TEXTURE] = state[DRAW_STATE_MATCAP_TEXTURE] !== null && isTextureGiven(options.matcapNormalTexture) ? options.matcapNormalTexture : null;
	state[DRAW_STATE_MATCAP_NORMAL_SCALE] = typeof options.matcapNormalScale === "number" && System.Number.isFinite(options.matcapNormalScale) ? options.matcapNormalScale : 1;
	state[DRAW_STATE_MATCAP_NORMAL_UV_TRANSFORM] = options.matcapNormalUvTransform !== undefined && options.matcapNormalUvTransform !== null ? options.matcapNormalUvTransform : IDENTITY_UV_TRANSFORM;
	state[DRAW_STATE_HATCHING_STRENGTH] = readHatchingStrength(options);
	state[DRAW_STATE_HATCHING_TEXTURE] = state[DRAW_STATE_HATCHING_STRENGTH] > 0 && isTextureGiven(options.hatchingTexture) ? options.hatchingTexture : null;
	state[DRAW_STATE_HATCHING_SCALE] = typeof options.hatchingScale === "number" && System.Number.isFinite(options.hatchingScale) ? options.hatchingScale : 1;
	state[DRAW_STATE_HATCHING_LEVELS] = readFiniteList(options.hatchingLevels, 4, HATCHING_LEVELS);
	state[DRAW_STATE_EMISSION_SCROLL] = readFiniteList(options.emissionScroll, 2, ZERO_SCROLL);
	state[DRAW_STATE_EMISSION_ROTATION_SPEED] = typeof options.emissionRotationSpeed === "number" && System.Number.isFinite(options.emissionRotationSpeed) ? options.emissionRotationSpeed : 0;
	state[DRAW_STATE_IS_EMISSION_PING_PONG] = options.isEmissionPingPong === true;
	state[DRAW_STATE_EMISSION_COLOR_SHIFT] = readFiniteList(options.emissionColorShift, 3, WHITE_COLOR);
	state[DRAW_STATE_EMISSION_COLOR_SHIFT_SPEED] = typeof options.emissionColorShiftSpeed === "number" && System.Number.isFinite(options.emissionColorShiftSpeed) ? options.emissionColorShiftSpeed : 0;
	state[DRAW_STATE_EMISSION_VIEW_SHIFT] = readFiniteList(options.emissionViewShift, 3, WHITE_COLOR);
	state[DRAW_STATE_EMISSION_VIEW_SHIFT_AMOUNT] = typeof options.emissionViewShiftAmount === "number" && System.Number.isFinite(options.emissionViewShiftAmount) ? System.Math.max(0, System.Math.min(1, options.emissionViewShiftAmount)) : 0;
	const emissionScroll = state[DRAW_STATE_EMISSION_SCROLL];
	const isEmissionAnimated = emissionScroll[0] !== 0 || emissionScroll[1] !== 0 || state[DRAW_STATE_EMISSION_ROTATION_SPEED] !== 0 || state[DRAW_STATE_EMISSION_COLOR_SHIFT_SPEED] !== 0 || state[DRAW_STATE_EMISSION_VIEW_SHIFT_AMOUNT] > 0;
	const isMatcapTransformed = state[DRAW_STATE_MATCAP_TEXTURE] !== null && (state[DRAW_STATE_MATCAP_BLUR] !== 0 || state[DRAW_STATE_MATCAP_UV_SCALE] !== 1 || state[DRAW_STATE_MATCAP_UV_ROTATION] !== 0 || state[DRAW_STATE_IS_MATCAP_ROLL_STABILIZED] || state[DRAW_STATE_IS_MATCAP_MASK_INVERTED]);
	state[DRAW_STATE_MORPH_WEIGHTS] = options.morphWeights !== undefined && options.morphWeights !== null ? options.morphWeights : null;
	state[DRAW_STATE_ALPHA_CUTOFF] = options.alphaCutoff !== undefined ? options.alphaCutoff : 0;
	state[DRAW_STATE_LOD_FADE] = readLodFade(options.lodFade);
	state[DRAW_STATE_CULL_MODE] = readDrawCullMode(options);
	state[DRAW_STATE_IS_ALPHA_IGNORED] = options.isAlphaIgnored === true && !(state[DRAW_STATE_ALPHA_CUTOFF] > 0) && blendMode === ToonBlendMode.alpha;
	const isSurfaceCovered = state[DRAW_STATE_CULL_MODE] !== CullMode.back || (state[DRAW_STATE_IS_ALPHA_IGNORED] && state[DRAW_STATE_BASE_COLOR_TEXTURE] !== null);
	state[DRAW_STATE_VERTEX_SHADE_OFFSET_CHANNEL] = readVertexShadeOffsetChannel(options);
	state[DRAW_STATE_VERTEX_SHADE_OFFSET_SCALE] = readVertexShadeOffsetScale(options);
	state[DRAW_STATE_VERTEX_DIFFUSE_CHANNEL] = readVertexDiffuseChannel(options);
	state[DRAW_STATE_VERTEX_DIFFUSE_STRENGTH] = readVertexDiffuseStrength(options);
	state[DRAW_STATE_SUN_DIRECTION_OVERRIDE] = readSunDirectionOverride(options);
	state[DRAW_STATE_SUN_DIRECTION_SPACE] = readSunDirectionSpace(options);
	state[DRAW_STATE_SUN_DIRECTION_BLEND] = options.sunDirectionBlend === ToonSunDirectionBlend.add ? ToonSunDirectionBlend.add : ToonSunDirectionBlend.replace;
	state[DRAW_STATE_FEATURE_BITS] = (state[DRAW_STATE_BASE_COLOR_TEXTURE] !== null ? TOON_DRAW_FEATURE_BASE_TEXTURE : 0) | (state[DRAW_STATE_EMISSIVE_TEXTURE] !== null ? TOON_DRAW_FEATURE_EMISSIVE_TEXTURE : 0) | (state[DRAW_STATE_DECAL_TEXTURE] !== null ? TOON_DRAW_FEATURE_DECAL_TEXTURE : 0) | (state[DRAW_STATE_MATCAP_TEXTURE] !== null ? TOON_DRAW_FEATURE_MATCAP : 0) | (state[DRAW_STATE_ANGEL_RING_TEXTURE] !== null ? TOON_DRAW_FEATURE_ANGEL_RING : 0) | (options.receivesShadow !== false ? TOON_DRAW_FEATURE_SHADOW : 0) | (state[DRAW_STATE_NORMAL_TEXTURE] !== null ? TOON_DRAW_FEATURE_NORMAL_MAP : 0) | (state[DRAW_STATE_BOX_PROJECTION_SCALE] > 0 ? TOON_DRAW_FEATURE_BOX_PROJECTION : 0) | (state[DRAW_STATE_MASK_TEXTURE] !== null ? TOON_DRAW_FEATURE_MASK_TEXTURE : 0) | (state[DRAW_STATE_SHADE_COLOR_TEXTURE] !== null ? TOON_DRAW_FEATURE_SHADE_COLOR_TEXTURE : 0) | (state[DRAW_STATE_FACE_SHADOW_TEXTURE] !== null ? TOON_DRAW_FEATURE_FACE_SHADOW_TEXTURE : 0) | (state[DRAW_STATE_IS_HAIR_HIGHLIGHTED] ? TOON_DRAW_FEATURE_HAIR_HIGHLIGHT : 0) | (isHairShifted ? TOON_DRAW_FEATURE_HAIR_SHIFT_TEXTURE : 0) | (state[DRAW_STATE_ALPHA_CUTOFF] > 0 ? TOON_DRAW_FEATURE_ALPHA_TEST : 0) | (state[DRAW_STATE_LOD_FADE] < 1 ? TOON_DRAW_FEATURE_LOD_FADE : 0) | (readShadeGradeStrength(options) > 0 ? TOON_DRAW_FEATURE_SHADE_GRADE : 0) | (readMaximumBrightness(options) > 0 ? TOON_DRAW_FEATURE_MAXIMUM_BRIGHTNESS : 0) | (state[DRAW_STATE_VERTEX_SHADE_OFFSET_CHANNEL] >= 0 || state[DRAW_STATE_VERTEX_DIFFUSE_CHANNEL] >= 0 ? TOON_DRAW_FEATURE_VERTEX_SHADE : 0) | (state[DRAW_STATE_SUN_DIRECTION_OVERRIDE] !== null ? TOON_DRAW_FEATURE_SUN_OVERRIDE : 0) | (isRampRowControlled ? TOON_DRAW_FEATURE_RAMP_ROW_CONTROL : 0) | (isMatcapTransformed ? TOON_DRAW_FEATURE_MATCAP_TRANSFORM : 0) | (state[DRAW_STATE_MATCAP_NORMAL_TEXTURE] !== null ? TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE : 0) | (state[DRAW_STATE_HATCHING_TEXTURE] !== null ? TOON_DRAW_FEATURE_HATCHING : 0) | (state[DRAW_STATE_PARALLAX_SCALE] !== 0 ? TOON_DRAW_FEATURE_PARALLAX : 0) | (isEmissionAnimated ? TOON_DRAW_FEATURE_EMISSION_ANIMATION : 0) | (state[DRAW_STATE_DISSOLVE_AMOUNT] > 0 ? TOON_DRAW_FEATURE_DISSOLVE : 0) | (state[DRAW_STATE_SHADOW_EXTINCTION] > 0 ? TOON_DRAW_FEATURE_SHADOW_EXTINCTION : 0) | (isSurfaceCovered ? TOON_DRAW_FEATURE_SURFACE_COVERAGE : 0) | (state[DRAW_STATE_UV_MOTION] !== null ? TOON_DRAW_FEATURE_UV_MOTION : 0);
}

//==============================================================================
// 렌더 상태 칸 쓰기. (스텐실, 깊이 비교, 깊이 쓰기, 그리기 차례 값, 그리기 꼴이 먼저고 주지 않은 스텐실과 깊이 비교는 재질의 것)
// - 재질의 깊이 쓰기는 셰이더를 든 재질만 drawMeshMaterialBody 가 건다. 그리기 차례 값의 재질 몫은 그리기 줄이 읽는다. (readItemRenderQueue)
//==============================================================================
/**
 * @param { Array<any> } state - 쓸 칸.
 * @param { object } options - 그리기 꼴.
 */
function writeRenderState(state, options) {
	const material = options.material !== undefined ? options.material : null;
	const stencilState = options.stencilState instanceof StencilState ? options.stencilState : (material !== null ? material.getStencilState() : null);
	const depthCompareIndex = readCompareFunctionIndex(options.depthCompare);
	state[DRAW_STATE_STENCIL_OPERATION_BITS] = readStencilOperationBits(stencilState);
	state[DRAW_STATE_STENCIL_VALUE_BITS] = readStencilValueBits(stencilState);
	state[DRAW_STATE_DEPTH_COMPARE] = depthCompareIndex >= 0 ? depthCompareIndex : (material !== null ? readCompareFunctionIndex(material.getDepthCompare()) : COMPARE_FUNCTION_LESS_EQUAL_INDEX);
	state[DRAW_STATE_DEPTH_WRITE] = typeof options.depthWrite === "boolean" ? (options.depthWrite ? 1 : 0) : -1;
	state[DRAW_STATE_RENDER_QUEUE] = readRenderQueueValue(options.renderQueue);
}

//==============================================================================
// 셰이더를 든 재질(LitMaterial, UnlitMaterial)이 정하는 푼 칸 쓰기. (writeDrawState 뒤에 부른다)
// - 그리기 꼴이 준 blendMode 와 alphaCutoff 가 재질 값보다 먼저다. 불투명도가 1 보다 작거나 재질이 섞는 방식을 정했으면 비치는 것이다.
// - 텍스처는 재질의 것이고 그리기 꼴의 툰 텍스처 칸은 읽지 않는다. (바탕색 텍스처 칸은 그리기 줄의 정렬과 그림자 캐시가 본다) 바깥선 껍데기는 없다.
//==============================================================================
/**
 * @param { Array<any> } state - 쓸 칸.
 * @param { object } options - 그리기 꼴.
 * @param { MaterialBase } material - 재질.
 */
function writeMeshMaterialState(state, options, material) {
	const materialBlendMode = material.getBlendMode();
	const blendMode = options.blendMode !== undefined ? options.blendMode : (materialBlendMode !== null ? materialBlendMode : ToonBlendMode.alpha);
	const baseColorBinding = material.readMeshTextureList().find((binding) => binding[0] === "baseColorTexture");
	state[DRAW_STATE_BLEND_MODE] = blendMode;
	state[DRAW_STATE_PREMULTIPLIED_OUTPUT] = blendMode !== ToonBlendMode.alpha ? 1 : 0;
	state[DRAW_STATE_IS_TRANSPARENT] = state[DRAW_STATE_IS_TRANSPARENT] || blendMode !== ToonBlendMode.alpha || materialBlendMode !== null || material.getOpacity() < 1;
	state[DRAW_STATE_ALPHA_CUTOFF] = options.alphaCutoff !== undefined && options.alphaCutoff > 0 ? options.alphaCutoff : material.readMeshAlphaCutoff();
	state[DRAW_STATE_IS_ALPHA_IGNORED] = (options.isAlphaIgnored === true || material.isMeshAlphaIgnored()) && !(state[DRAW_STATE_ALPHA_CUTOFF] > 0) && blendMode === ToonBlendMode.alpha && materialBlendMode === null;
	state[DRAW_STATE_BASE_COLOR_TEXTURE] = baseColorBinding !== undefined ? baseColorBinding[1] : null;
	state[DRAW_STATE_HAS_OUTLINE] = false;
}

//==============================================================================
// 가짜 그림자 프로그램의 갈래. (알파 시험과 디졸브, 그림자 깊이 칸 번호와 같은 비트)
// - 셰이더를 든 재질의 알파 시험은 엔진의 메시 꼴 셰이더(LitMaterial, UnlitMaterial)만 한다. (게임이 지은 셰이더의 그림자 깊이 글은 모른다)
//==============================================================================
/**
 * @param { Array<any> } state - 푼 칸.
 * @returns { number } DEPTH_VARIANT_ALPHA_TEST, DEPTH_VARIANT_DISSOLVE, DEPTH_VARIANT_UV_MOTION 의 합.
 */
export function readFakeShadowVariant(state) {
	const material = state[DRAW_STATE_MATERIAL];
	const shader = material !== null ? material.getShader() : null;
	const isAlphaTested = state[DRAW_STATE_ALPHA_CUTOFF] > 0 && (shader === null || shader.getName().startsWith("vanilla/"));
	return (isAlphaTested ? DEPTH_VARIANT_ALPHA_TEST : 0) | (state[DRAW_STATE_DISSOLVE_AMOUNT] > 0 ? DEPTH_VARIANT_DISSOLVE : 0) | (isAlphaTested && state[DRAW_STATE_UV_MOTION] !== null ? DEPTH_VARIANT_UV_MOTION : 0);
}

//==============================================================================
// 가짜 그림자의 스텐실 견주기와 연산. (equal 에 keep 이면 통과 연산을 incrementWrap 으로 바꿔, 그린 자리가 다시 통과하지 않아 겹쳐도 한 번만 어두워진다)
//==============================================================================
/**
 * @param { StencilState | null } stencilState - 꼴의 stencilState.
 * @returns { number } readStencilOperationBits 의 비트.
 */
function readFakeShadowStencilOperationBits(stencilState) {
	const operationBits = readStencilOperationBits(stencilState);
	if (stencilState === null || stencilState.compare !== CompareFunction.equal || stencilState.passOperation !== StencilOperation.keep) {
		return operationBits;
	}
	return replaceStencilPassOperation(operationBits, StencilOperation.incrementWrap);
}

//==============================================================================
// 앞머리 그림자를 받는 그리기의 스텐실 걸기 쓰기. (그리기의 스텐실 견주기만 하고 바꾸지 않는다, 메시 길이면 통과한 자리에 맨 위 비트를 적는다)
// - 깊이 비교로 보이는 화소만 고르니, 그리기가 스텐실로 가린 자리는 뒤의 것에 덮일 수 있다. 그래서 그리기의 견주기를 다시 한다.
//   견주고 바꾸는 그리기(통과 연산이 keep 이 아닌 것)는 제가 바꾼 값을 다시 견주게 되니 견주지 않는다.
//==============================================================================
/**
 * @param { Array<any> } state - 푼 칸.
 * @param { boolean } isMarked - 메시 길인지. (맨 위 비트를 적는다, 견줄 때는 그 비트를 보지 않는다)
 * @returns { Array<number> } [견주기와 연산 비트, 값 비트]
 */
function readHairShadowReceiverStencil(state, isMarked) {
	const operationBits = state[DRAW_STATE_STENCIL_OPERATION_BITS];
	const valueBits = state[DRAW_STATE_STENCIL_VALUE_BITS];
	const isTested = operationBits >= 0 && (operationBits & 7) !== COMPARE_FUNCTION_ALWAYS_INDEX && (operationBits >> 9) === 0;
	if (!isMarked) {
		return isTested ? [operationBits, valueBits & 0xffff] : [-1, 0];
	}
	const lowBits = HAIR_SHADOW_STENCIL_BIT - 1;
	const compareIndex = isTested ? operationBits & 7 : COMPARE_FUNCTION_ALWAYS_INDEX;
	return [replaceStencilPassOperation(compareIndex, StencilOperation.replace), (isTested ? valueBits & lowBits : 0) | HAIR_SHADOW_STENCIL_BIT | ((isTested ? (valueBits >> 8) & lowBits : 0) << 8) | (HAIR_SHADOW_STENCIL_BIT << 16)];
}

//==============================================================================
// 가짜 그림자를 밀 월드 옮김 쓰기. (normalize(normalize(해가 나아가는 쪽) + fakeShadowDirection) x fakeShadowOffset, 더한 길이가 0 이면 밀지 않는다)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @param { ArrayLike<number> } sunDirection - 해가 나아가는 쪽. ([x, y, z])
 * @param { Array<number> } target - 쓸 칸.
 * @returns { Array<number> } target.
 */
function writeFakeShadowShift(options, sunDirection, target) {
	const direction = readFiniteList(options.fakeShadowDirection, 3, FAKE_SHADOW_DIRECTION);
	const offset = typeof options.fakeShadowOffset === "number" && System.Number.isFinite(options.fakeShadowOffset) ? options.fakeShadowOffset : FAKE_SHADOW_OFFSET;
	const sunLength = readHypot(sunDirection[0], sunDirection[1], sunDirection[2]);
	const sunScale = sunLength > 0 ? 1 / sunLength : 0;
	const x = sunDirection[0] * sunScale + direction[0];
	const y = sunDirection[1] * sunScale + direction[1];
	const z = sunDirection[2] * sunScale + direction[2];
	const length = readHypot(x, y, z);
	const scale = length > 0.000001 ? offset / length : 0;
	target[0] = x * scale;
	target[1] = y * scale;
	target[2] = z * scale;
	return target;
}

//==============================================================================
// 램프 텍스처의 확산 줄. (그리기 꼴의 rampRow, 수가 아니거나 0 보다 작으면 0, 반올림)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 0 이상의 정수.
 */
function readRampRow(options) {
	const rampRow = options.rampRow;
	return typeof rampRow === "number" && System.Number.isFinite(rampRow) && rampRow > 0 ? System.Math.round(rampRow) : 0;
}

//==============================================================================
// 반사 램프 좌표 옮김 세기. (그리기 꼴의 specularRampOffsetStrength, 수가 아니면 0, 음수도 받는다)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 세기.
 */
function readSpecularRampOffsetStrength(options) {
	const specularRampOffsetStrength = options.specularRampOffsetStrength;
	return typeof specularRampOffsetStrength === "number" && System.Number.isFinite(specularRampOffsetStrength) ? specularRampOffsetStrength : 0;
}

//==============================================================================
// 매트캡 흐림. (그리기 꼴의 matcapBlur, 밉 단계, 수가 아니거나 0 이하면 0)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 밉 단계.
 */
function readMatcapBlur(options) {
	const matcapBlur = options.matcapBlur;
	return typeof matcapBlur === "number" && System.Number.isFinite(matcapBlur) && matcapBlur > 0 ? matcapBlur : 0;
}

//==============================================================================
// 해칭 세기. (그리기 꼴의 hatchingStrength, 주지 않거나 수가 아니면 1, 0 ~ 1 로 자른다)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 0 ~ 1 의 세기.
 */
function readHatchingStrength(options) {
	const hatchingStrength = options.hatchingStrength;
	return typeof hatchingStrength === "number" && System.Number.isFinite(hatchingStrength) ? System.Math.max(0, System.Math.min(1, hatchingStrength)) : 1;
}

//==============================================================================
// 그리기의 그림자 꿰뚫음 계수. (1 / 월드 거리, 그리기 꼴의 값이 0 보다 크면 그것, 아니면 재질의 것(LitMaterial.setShadowExtinction), 음수와 수가 아닌 값은 0 이고 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @param { MaterialBase | null } material - 그리기 꼴의 재질.
 * @returns { number } 계수. (0 이상)
 */
function readShadowExtinction(options, material) {
	const shadowExtinction = options.shadowExtinction;
	if (typeof shadowExtinction === "number" && System.Number.isFinite(shadowExtinction) && shadowExtinction > 0) {
		return shadowExtinction;
	}
	return material !== null ? material.readMeshShadowExtinction() : 0;
}

//==============================================================================
// 시차 배. (그리기 꼴의 parallaxScale, 주지 않거나 수가 아니면 0 이라 끔)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 시차 배.
 */
function readParallaxScale(options) {
	const parallaxScale = options.parallaxScale;
	return typeof parallaxScale === "number" && System.Number.isFinite(parallaxScale) ? parallaxScale : 0;
}

//==============================================================================
// 수 칸 목록. (앞 count 칸이 모두 수인 배열이면 그것, 아니면 기본값)
//==============================================================================
/**
 * @param { ArrayLike<number> | undefined | null } list - 그리기 꼴의 목록.
 * @param { number } count - 읽을 칸 수.
 * @param { ArrayLike<number> } defaultList - 기본값.
 * @returns { ArrayLike<number> } 쓸 목록.
 */
function readFiniteList(list, count, defaultList) {
	if (list === undefined || list === null || typeof list.length !== "number" || list.length < count) {
		return defaultList;
	}
	for (let index = 0; index < count; ++index) {
		if (typeof list[index] !== "number" || !System.Number.isFinite(list[index])) {
			return defaultList;
		}
	}
	return list;
}

//==============================================================================
// 매트캡 UV 배. (그리기 꼴의 matcapUvScale, 수가 아니거나 0 이하면 1)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } UV 배.
 */
function readMatcapUvScale(options) {
	const matcapUvScale = options.matcapUvScale;
	return typeof matcapUvScale === "number" && System.Number.isFinite(matcapUvScale) && matcapUvScale > 0 ? matcapUvScale : 1;
}

//==============================================================================
// 그리기 꼴의 lodFade 풀기. (LodGroup.getLevelFade 의 값, 수가 아니거나 주지 않으면 1, -1 ~ 1 로 자른다)
//==============================================================================
/**
 * @param { number | undefined } lodFade - 꼴의 lodFade.
 * @returns { number } -1 ~ 1. (1 이면 디더 없음)
 */
function readLodFade(lodFade) {
	if (typeof lodFade !== "number" || !System.Number.isFinite(lodFade)) {
		return 1;
	}
	return System.Math.min(System.Math.max(lodFade, -1), 1);
}

//==============================================================================
// 그리기가 쓸 모프 가중치. (모형에 모프 타깃이 없거나 가중치가 모두 0 에 가까우면 null, 그 그리기는 모프 없는 프로그램으로 그린다)
// - 꼴의 morphWeights 를 주지 않으면 모형의 기본 가중치(mesh.morphWeights, GLB 의 mesh.weights)를 쓴다.
// - ToonRenderer, ToonScreenOutline, ToonDrawQueue(그림자 캐시의 드리우개 기록, 미리 짓기)가 같은 것으로 가린다. 가중치는 그릴 때마다 읽으니 게임이 배열을 그 자리에서 고쳐도 된다.
//==============================================================================
/**
 * @param { object } mesh - ToonRenderer.createMesh 의 결과.
 * @param { ArrayLike<number> | null | undefined } morphWeights - 그리기 꼴의 morphWeights. (주지 않았으면 null 이나 undefined)
 * @returns { ArrayLike<number> | null } 쓸 가중치. (타깃 차례, 쓰지 않으면 null)
 */
export function readActiveMorphWeights(mesh, morphWeights) {
	if (mesh === null) {
		return null;
	}
	const morph = mesh.morph;
	if (morph === undefined || morph === null) {
		return null;
	}
	const weights = morphWeights !== undefined && morphWeights !== null ? morphWeights : mesh.morphWeights;
	const count = System.Math.min(weights.length, morph.targetCount);
	for (let index = 0; index < count; ++index) {
		if (System.Math.abs(weights[index]) >= MORPH_WEIGHT_EPSILON) {
			return weights;
		}
	}
	return null;
}

//==============================================================================
// 미리 짓기 요청이 모프 타깃을 넣은 프로그램 칸을 쓰는지. (ToonDrawQueue.readProgramRequests 의 isMorphed, 없으면 몸 기능 비트의 모프 비트)
//==============================================================================
/**
 * @param { object } request - { featureMask, lightFeatureMask, isMorphed } (isMorphed 는 없을 수 있다)
 * @returns { boolean } 모프 칸이면 참.
 */
function isMorphedProgramRequest(request) {
	if (request.isMorphed !== undefined) {
		return request.isMorphed === true;
	}
	return request.featureMask >= 0 && (request.featureMask & TOON_DRAW_FEATURE_MORPH) !== 0;
}

//==============================================================================
// 미리 짓기 요청이 물체마다의 점광 번호 목록을 도는 몸을 쓰는지. (점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많은 장면)
//==============================================================================
/**
 * @param { object } request - { isPointLightListed } (없을 수 있다)
 * @returns { boolean } 그 몸이면 참.
 */
function isListedProgramRequest(request) {
	return request.isPointLightListed === true;
}

//==============================================================================
// 미리 짓기 요청이 LOD 교차 페이드 디더를 넣은 프로그램 칸을 쓰는지. (ToonDrawQueue.readProgramRequests 의 isLodFaded, 없으면 몸 기능 비트의 LOD 교차 페이드 비트)
//==============================================================================
/**
 * @param { object } request - { featureMask, isLodFaded } (isLodFaded 는 없을 수 있다)
 * @returns { boolean } LOD 교차 페이드 칸이면 참.
 */
function isLodFadedProgramRequest(request) {
	if (request.isLodFaded !== undefined) {
		return request.isLodFaded === true;
	}
	return request.featureMask >= 0 && (request.featureMask & TOON_DRAW_FEATURE_LOD_FADE) !== 0;
}

//==============================================================================
// 미리 짓기 요청이 쓰는 그림자 깊이 칸 번호. (DEPTH_VARIANT_ALPHA_TEST, DEPTH_VARIANT_DISSOLVE, DEPTH_VARIANT_UV_MOTION 의 합, 0 이면 기본 깊이, 텍스처 좌표의 움직임은 몸의 그리기 낱말에서 읽는다)
//==============================================================================
/**
 * @param { object } request - { featureMask, isShadowAlphaTested, isShadowDissolved } (없으면 거짓)
 * @returns { number } 그림자 깊이 칸 번호.
 */
function readRequestDepthVariant(request) {
	const isUvMoved = request.isShadowAlphaTested === true && request.featureMask >= 0 && (request.featureMask & TOON_DRAW_FEATURE_UV_MOTION) !== 0;
	return (request.isShadowAlphaTested === true ? DEPTH_VARIANT_ALPHA_TEST : 0) | (request.isShadowDissolved === true ? DEPTH_VARIANT_DISSOLVE : 0) | (isUvMoved ? DEPTH_VARIANT_UV_MOTION : 0);
}

//==============================================================================
// 미리 짓기 요청이 쓰는 바깥선 낱말. (없거나 바깥선을 그리지 않으면 0)
//==============================================================================
/**
 * @param { object } request - { outlineFeatureMask } (없으면 0)
 * @returns { number } 바깥선 낱말.
 */
function readRequestOutlineFeatureMask(request) {
	return typeof request.outlineFeatureMask === "number" ? request.outlineFeatureMask : 0;
}

//==============================================================================
// 툰 렌더러. (MeshBuilder 와 readGlbArrays 의 배열을 한 색 재질과 바깥선으로 그린다)
// - Renderer3D 를 상속한다. 프레임 시작과 끝, GL 상태 적어 두기와 되돌리기, 화면 사각형, 카메라 상대 렌더 원점, 프레임 블록 고리, 프레임 통계는 Renderer3D 의 것이고,
//   여기서는 beginFrame, forgetAllUniformValues, writeFrameBlockValues, destroy 를 덮어써 품질과 그림자, 툰 유니폼 기억, 프레임 블록의 툰 칸, 툰 자원을 더한다.
// - 빛: ToonLightSet 하나를 기본으로 든다. 해(방향과 색, 그림자), 하늘색과 땅색의 바탕빛, 채움 빛, 점광과 스포트라이트(TOON_MAXIMUM_POINT_LIGHTS 까지), 림 빛, 하이라이트, 빛 꼴(÷π).
//   셀 셰이딩은 그늘 램프다. (유니티 툰 셰이더의 바탕, 1 차 그늘, 2 차 그늘과 Step, Feather, 그림자는 그늘 색으로 들어간다, 경계는 fwidth 로 계단 없이, 램프 텍스처도 된다)
//   해는 램프 색을 통째로, 채움 빛과 점광과 스포트라이트는 램프의 밝기 단계를 받는다. 하이라이트와 림은 단단한 툰 꼴에서 부드러운 꼴까지. 셈은 ToonLightSet 머리말에 있다.
//   setLight, setSunDirection, setFillLight, setShade, setShadeRamp, clearShadeRamp, setBandCount, setBandRamp, setRampTexture, setSpecularRamp, clearSpecularRamp, setRimLight, setRimShade, setBacklight, setSpecular, setPointLights, setPointLightLimit,
//   setLightModel 은 기본 묶음을 고친다. 그리기마다 options.lightSet 으로 다른 묶음(createLightSet)을 줄 수 있다. (재질마다 그늘 색이 다를 때)
// - 노멀: 모형 행렬과 본 행렬의 왼쪽 위 3x3 의 역행렬의 전치로 옮긴다. (늘이고 줄인 모형도 빛이 맞다, 정점 조각이 고친 행렬도 같다)
// - 재질: 꼭짓점의 색(sRGB), 빛남(바탕색에 곱해 더함), 빛을 받지 않음. 꼭짓점 UV(arrays.uvData, 2 씩)가 있으면 텍스처를 읽는다.
// - 그리기 꼴(options, 기본값이면 지금까지와 같은 화면):
//   tintColor [r, g, b, a] sRGB 와 alpha. tintAmount 를 주면(0 ~ 1) 틴트를 곱하지 않고 sRGB 로 섞는다. (맞은 번쩍임, 고장 빨강, 선형 색 공간은 선형으로 섞는다)
//   glowScale 꼭짓점 빛남의 배(기본 1), colorScale 마지막 선형 색의 배(기본 1, 거울에 비친 모습을 어둡게), emissiveColor [r, g, b] sRGB 와 emissiveIntensity(선형 배, 기본 1, 색 기본 검정).
//   baseColorTexture(바탕색에 곱함, 알파는 불투명도에), emissiveTexture(빛남 색에 곱함), uvTransform [u 옮김, v 옮김, u 배, v 배] (KHR_texture_transform 의 offset, scale).
//   uvMotion { rotation, pivot, axes, maskTexture } 은 바탕 UV 의 움직임이다. 배를 건 UV 를 pivot (기본 [0.5, 0.5]) 둘레로 rotation (라디안, 기본 0, u' = cos u + sin v, v' = -sin u + cos v) 만큼 돌린 뒤 uvTransform 의 옮김을 더한다.
//   maskTexture (isColorData false) 는 배만 건 UV 로 읽은 R 을 돌림과 옮김에 곱하는 마스크다. axes [U 축 u, U 축 v, V 축 u, V 축 v] (기본 [1, 0, 0, 1]) 는 꼭짓점 UV 에 옮김이 이미 구워진 모형에서 돌림이 볼 두 축이다. (VRM MToon 의 UV Animation)
//   바탕색, 빛남, 노멀 맵, 마스크, 그늘 색, 컨트롤 텍스처, 해칭과, 껍데기 바깥선의 텍스처, 알파 시험 그림자와 선의 판의 알파 시험이 같이 움직인다. 데칼, 라이트맵, 디졸브는 제 UV 그대로고 상자 투영에는 걸리지 않는다. 준 그리기만 기능 비트 uvMotion 으로 그린다.
//   decalTexture 는 바탕색 위에 알파로 덮는다(색 = 텍스처 x decalColor). decalEmission 만큼 그 색으로 빛난다. decalUvTransform 은 묶음 그림의 한 칸을 고를 때.
//   alphaCutoff 는 불투명도가 그보다 작은 화소를 버린다. (0 이면 끔, glTF MASK)
//   해 그림자와 점광 그림자의 깊이도 같은 불투명도(alpha, tintColor 와 인스턴스 틴트 알파, 바탕 텍스처 알파)로 버려 그림자가 오린 모양을 따른다. (유니티 URP ShadowCaster 의 _ALPHATEST_ON, 머티리얼 표면 조각이 바꾼 알파는 그림자에 들지 않는다)
//   isAlphaIgnored (기본 false) 가 true 면 바탕 텍스처의 알파를 불투명도에 곱하지 않는다. (glTF OPAQUE, 투명한 판에 그려도 알파가 1 이고 alpha 로 흐려도 고르게 비친다) alphaCutoff 를 주거나 blendMode 를 alpha 밖으로 정하면 읽는다.
//   cullMode (CullMode, 기본은 재질의 것, 재질도 없으면 back) 는 면 버리기다. off 면 양면, front 면 뒷면만 그린다. (glTF doubleSided)
//   몸과 해, 점광, 가짜 그림자, 앞머리 그림자와 선의 판(화면 공간 바깥선, 모서리 어둠, 깊이 림, 화면 공간 반사)이 같이 따르고 뒷면의 노멀은 보이는 쪽으로 뒤집는다. 바깥선 껍데기는 이 값과 상관없이 껍데기의 뒷면만 그린다.
//   LitMaterial 과 UnlitMaterial 을 준 그리기도 이 값이 재질의 것보다 먼저다. 값이 다른 그리기는 자동 인스턴싱으로 묶지 않는다.
//   blendMode: ToonBlendMode.alpha(기본, 곧은 알파), premultiplied(미리 곱한 알파), additive(더하기). alpha 가 아니면 비치는 것으로 그린다.
//   stencilState (StencilState, 기본은 재질의 것, 재질도 없으면 스텐실을 쓰지 않음) 는 몸과 바깥선 껍데기에 같이 거는 스텐실이다. 재질의 것을 이 그리기만 끄려면 new StencilState() 를 준다. (늘 통과하고 아무것도 바꾸지 않는다)
//   depthCompare (CompareFunction, 기본은 재질의 것, 재질도 없으면 lessEqual) 는 깊이 비교다. greater 면 다른 것에 가려진 자리만 그린다.
//   depthWrite (기본은 불투명하면 true, 비치면 false) 는 깊이를 쓸지다. 비치는 것에 true 를 주면 그 그리기는 깊이를 쓴다.
//   renderQueue (0 ~ 5000, 기본 -1 이면 재질의 것, 재질도 정하지 않았으면 불투명 2000, 알파 시험 2450, 비침 3000) 는 그리기 줄이 그리는 차례 값이다. 작은 것부터 그린다. 렌더러를 바로 부르면 부른 차례대로라 보지 않는다.
//   불투명한 것과 비치는 것은 이 값과 상관없이 따로 모아 그린다. 바깥선 껍데기는 불투명한 몸을 다 그린 뒤 같은 차례로 그린다. 스텐실에 기대는 차례(눈썹 다음 머리카락 같은 것)는 이 값으로 정한다.
//   스텐실, 깊이 비교, 깊이 쓰기는 그림자 깊이 판과 선의 판에 걸지 않는다. 프로브를 찍는 판에는 스텐실이 없어 스텐실만 걸지 않는다. 값이 다른 그리기는 자동 인스턴싱으로 묶지 않는다. 셰이더는 바뀌지 않는다. (유니티 툰 셰이더의 Stencil, lilToon 의 Stencil 자리)
//   깊이 먼저(isDepthPrepassed)와 같이 주면 깊이만 먼저 그릴 때는 스텐실을 견주기만 하고 색을 칠할 때 한 번 바꾼다. 깊이 비교가 lessEqual 이 아닌 그리기는 깊이를 먼저 그리지 않는다.
//   isFakeShadow (기본 false) 가 true 면 몸과 바깥선 대신 가짜 그림자를 그린다. (drawMeshFakeShadow 와 같다, 그리기 줄과 인스턴스 그리기에 넘길 때) 머리카락이 얼굴에 드리우는 또렷한 그림자를 그림자 맵 없이 그리는 데 쓴다.
//   모형을 normalize(해가 나아가는 쪽 + fakeShadowDirection (월드 [x, y, z], 기본 [0, 0, 0])) x fakeShadowOffset (월드 거리, 기본 0.02) 만큼 밀어, 바탕색에 fakeShadowColor ([r, g, b] sRGB, 기본 [0.8, 0.7, 0.75]) 를 곱한다.
//   해는 그리기의 빛 묶음(lightSet)의 것이고, sunDirectionOverride 를 주면 몸처럼 그것으로 바꾼다. 색은 선형 색을 담는 판이면 선형으로 바꿔 곱한다. 빛, 텍스처 색, 틴트는 읽지 않는다.
//   그릴 자리는 꼴의 stencilState 로 고른다. (재질의 것은 보지 않는다) 얼굴이 51 을 남기고 머리카락이 0 을 남긴 뒤, 가짜 그림자를 { reference: 51, compare: equal } 로 그리면 얼굴에만 나온다.
//   compare 가 equal 이고 passOperation 이 keep 이면 엔진이 incrementWrap 으로 바꿔 걸어, 머리카락이 여러 겹이거나 여러 모형의 그림자가 겹쳐도 한 번만 어두워진다. (그린 자리의 스텐실이 1 커진다, keep 밖의 연산을 주면 그대로 쓴다)
//   depthCompare 의 기본은 always 다. (민 머리카락이 얼굴 속에 묻혀도 나오게, 앞에 다른 것이 있으면 그것이 스텐실을 바꾸게 한다) depthWrite 의 기본은 false 다.
//   그리기 줄은 비치는 것으로 다뤄 불투명한 것과 바깥선 뒤에 그리고, renderQueue 의 기본은 2500 이라 비치는 것 가운데 먼저다. 그림자를 드리우지 않고 선의 판과 프로브에 들지 않는다.
//   모프, 뼈대, 머티리얼 정점 조각, 디졸브, alphaCutoff (바탕 텍스처 알파), lodFade 는 몸과 같이 걸린다. LitMaterial 과 UnlitMaterial 을 주면 정점 조각과 알파 시험은 재질의 것이다. (cullMode 는 몸과 같다)
//   isHairShadowCaster, receivesHairShadow (기본 false) 는 앞머리 그림자를 드리우는 것(머리카락)과 받는 것(얼굴)이다. 그리기 줄이 읽어 품질 단계에 맞는 길로 그린다. (DrawQueue3D.setHairShadow, 렌더러를 바로 부르면 보지 않는다)
//   softEdge 는 pow(|dot(N, V)|, softEdge) 를 불투명도에 곱해 가장자리를 엷게 한다. (0 이면 끔, 프레넬 꼴)
//   isMirrored 는 감기를 뒤집어 그린다. 주지 않으면 모형 행렬의 행렬식이 음수일 때 스스로 뒤집는다. 보기 행렬이 거울에 비쳤으면 그것도 더해 뒤집는다.
//   indexStart, indexCount 는 몸의 꼭짓점 번호 가운데 그 자리만 그린다. (GLB 재질 범위, 숨긴 부분) outlineIndexStart, outlineIndexCount 는 바깥선 껍데기.
//   material(재질, ToonMaterial 이나 재질 바탕 MaterialBase 를 상속한 것, 셰이더 조각을 끼운다, 주지 않으면 툰 기본 재질 값과 이 꼴로 그린다), textures({ 유니폼 이름: 텍스처 }), onBeforeDraw(program, webGL2RenderingContext, ToonProgramKind) 는 확장 자리다. (toonmaterial.js 머리말)
//   lightSet(ToonLightSet) 은 그 그리기의 빛 묶음이다.
//   receivesShadow (기본 true) 가 false 면 해의 그림자를 보지 않는다. shadeOffset 은 빛을 받는 몫에 더해 그늘 경계를 옮긴다. (길티기어 Xrd 의 꼭짓점 색 문턱, 유니티 툰 셰이더의 Shading Grade Map 꼴)
//   isShadowOnly (기본 false) 는 그림자만 드리우고 몸, 바깥선, 선의 판에는 그리지 않는다. (그리기 줄이 읽는다, 그림자용으로 가벼운 메시를 따로 줄 때, 유니티 ShadowCastingMode.ShadowsOnly 와 같다)
//   castsCharacterShadow (기본 false) 는 해 그림자 판의 캐릭터 칸(ShadowMap.setCharacterShadowEnabled)에도 드리운다. (DrawQueue3D.drawShadows 가 읽는다, castsShadow 와 상관없다, 비치는 것은 드리우지 않는다)
//   receivesCharacterShadow (기본 false) 는 캐릭터 칸의 그림자까지 받는다. 장면 칸과 캐릭터 칸 가운데 더 어두운 쪽을 써서 겹친 자리가 두 번 어두워지지 않는다. 캐릭터 칸은 캐릭터 둘레만 덮어 텍셀이 촘촘하니 그림자 가장자리가 덜 계단진다.
//   캐릭터 몸은 castsShadow: false, castsCharacterShadow: true, receivesCharacterShadow: true 로, 그 그림자가 질 땅은 receivesCharacterShadow: true 로 준다. (받는 것만 받고, 켜지 않은 그리기에는 캐릭터 칸의 그림자가 없다)
//   castsShadow 를 켠 채 두면 캐릭터 칸이 없는 품질 단계에서도 장면 칸에 그림자가 남는다. 대신 캐릭터가 움직일 때 장면 칸도 덧그린다. receivesShadow 가 false 면 둘 다 받지 않는다. (LitMaterial 도 받는다)
//   언리얼 프리미티브의 cast_inset_shadow (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/PrimitiveComponent) 와 같은 자리의 기능이다. "Whether this component should create a per-object shadow that gives higher effective shadow resolution."
//   shadowExtinction (1 / 월드 거리, 0 이상, 기본 0 이면 끔) 은 그림자 꿰뚫음이다. 해 그림자가 가린 것의 두께에 따라 옅어져 귀나 손가락처럼 얇은 곳의 그림자가 부드럽게 비친다. 받는 몫은 exp(-shadowExtinction x 두께) 다.
//   두께는 빛 쪽 겉면에서 받는 면까지의 월드 거리다. (그림자 판에서 읽으니 텍셀의 반쯤까지 어긋날 수 있다) 1 이면 1 만큼 지난 자리가 36%, 10 이면 0.1 만큼 지난 자리가 36% 빛을 받는다. 0 은 다 비치는 것이 아니라 셈을 끈 것(가리면 0)이다.
//   거르기 셋(ShadowFilter)과 캐릭터 칸에 모두 걸리고, 점광과 스포트라이트 그림자에는 걸지 않는다. 켠 그리기만 갈래 shadowExtinction 을 넣은 몸 변형으로 그린다. (품질 항목 shadowPenetration 이 거짓이면 무시한다, setShadowExtinctionEnabled)
//   LitMaterial 그리기에도 걸린다. 이 값이 0 이면 재질의 값(LitMaterial.setShadowExtinction)을 쓴다.
//   언리얼 툰 프로필 shadow_extinction_coefficient (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct)
//   "A value of 1 means that exp(-1)=36% of the energy will remain after 1 meter."
//   specularScale, rimScale (기본 1) 은 그 그리기의 하이라이트와 림 배다. (0 이면 없음, 재질마다의 세기)
//   normalTexture 는 접선 공간 노멀 맵이다. (RGB = 노멀 x 0.5 + 0.5, 접선 틀은 화면 미분으로 셈하니 모형에 접선 어트리뷰트가 없어도 된다) normalTexture 는 색 자료가 아니니 createTexture 의 isColorData 를 false 로 짓는다. createCompressedTexture 로 지은 BC5(빨강과 초록)면 xy 에서 z 를 되살린다. normalScale (기본 1) 은 맵 노멀의 xy 배다. (0 이면 모형 노멀 그대로, glTF normalTexture.scale 과 같은 셈)
//   boxProjectionScale (기본 0 이면 끔) 를 주면 바탕색과 노멀 맵을 모형 좌표의 상자 투영(면 노멀이 가장 큰 축의 나머지 두 좌표 x 값)으로 읽는다. UV 없는 모형용. (유니티 Triplanar, 언리얼 WorldAlignedTexture)
//   minimumBrightness (기본 0) 는 빛을 받는 몸 색의 밝기 바닥이다. 확산 몫을 바탕색 x 그 값 아래로 내리지 않아 그늘이 새까맣게 가라앉지 않는다. (lilToon 의 明るさの下限, 유니티 툰 셰이더의 최소 밝기와 같은 뜻) 하이라이트, 림, 빛남은 그 위에 그대로 더한다. 0 이면 화면이 그대로다.
//   maximumBrightness (기본 0 이면 끔) 는 그 천장이다. 확산 몫을 바탕색 x 그 값 위로 올리지 않아 센 빛에 하얗게 날지 않는다. (채널마다, 확산 = 바탕색 x clamp(빛, minimumBrightness, maximumBrightness), lilToon 의 明るさの上限)
//   하이라이트, 림, 빛남은 그 위에 그대로 더한다. 0 보다 큰 값을 준 그리기만 기능 비트 maximumBrightness 로 그 셈을 넣은 몸 변형으로 그린다. (0 이면 셈이 없다)
//   maskTexture 는 텍셀마다 R 을 하이라이트, G 를 림, B 를 매트캡 세기에 곱하는 마스크다. (유니티 툰 셰이더의 High Color Mask, Rim Light Mask, MatCap Mask 를 한 장에 묶음) maskTexture 는 색 자료가 아니니 createTexture 의 isColorData 를 false 로 짓는다.
//   UV 는 노멀 맵과 같다. (uvTransform 을 건 UV, 상자 투영이면 상자 UV) 마스크를 주지 않은 그리기는 기능 비트로 샘플러와 셈이 프로그램에서 빠져 화면과 비용이 그대로다.
//   A 는 그늘 경계 옮김이다. shadeGradeStrength (기본 0 이면 끔) 를 주면 (A x 2 - 1) x shadeGradeStrength 를 shadeOffset 처럼 빛을 받는 몫에 더한다. (0.5 는 그대로, 밝을수록 빛 쪽, 해, 채움 빛, 점광 모두)
//   (유니티 툰 셰이더의 Shading Grade Map, lilToon 의 AO マップ, 언리얼 툰 프로필의 diffuse_ramp_offset_texture 와 같은 셈) maskTexture 와 0 보다 큰 값을 함께 준 그리기만 기능 비트 shadeGrade 로 그 셈을 넣은 몸 변형으로 그린다.
//   shadeColorTexture 는 그늘 색 텍스처다. (sRGB 색 자료, UV 는 노멀 맵과 같다) shadeColorBlend (ToonShadeColorBlend.multiply 기본이면 바탕색 x 텍셀, replace 면 텍셀) 로 그늘 쪽 바탕색을 정하고 해를 받는 몫으로 바탕색과 섞는다.
//   해를 다 받는 밝은 면은 바탕색 그대로다. (유니티 툰 셰이더의 1st Shade Map, 길티기어 Xrd 의 틴트 텍스처, lilToon 의 그늘 색 텍스처) 그 뒤 빛 셈은 그대로라 그늘 단 색이 다시 곱해진다.
//   replace 로 유니티 툰 셰이더처럼 그림 색을 그대로 보이려면 그늘 램프의 그늘 단 색을 밝게 둔다. (setShade 의 color, setShadeRamp)
//   faceShadowTexture 는 얼굴 그림자 맵이다. (R 이 문턱, 빛이 faceRight 쪽에서 올 때를 그린 것, 색 자료가 아니니 createTexture 의 isColorData 를 false 로, 거리장처럼 매끈하게 그린 것을 권함)
//   얼굴은 노멀로 해 그늘을 셈하지 않고, 해 방향을 머리의 수평면에 내려 앞에서 얼마나 돌았는지(앞 0, 옆 0.5, 뒤 1)를 문턱과 견줘 문턱이 크면 빛, 작으면 그늘로 손그림 모양대로 낸다.
//   해가 왼쪽이면 u 를 1 - u 로 뒤집어 읽으니 얼굴 UV 는 u = 0.5 를 두고 좌우 대칭이어야 한다. (하이파이 러시, 명조의 얼굴 그림자, 언리얼 툰의 거리장 램프 오프셋)
//   faceForward [x, y, z] (월드, 기본 [0, 0, 1]) 는 머리 앞, faceRight [x, y, z] (월드, 기본 [1, 0, 0]) 는 얼굴 UV 의 u 가 커지는 쪽이다. faceShadowSoftness (기본 0.02) 는 문턱 경계의 부드러움이다.
//   해의 램프 자리와 받는 몫만 바뀌고 채움빛, 점광, 그림자 맵은 그대로다. 뼈대 캐릭터는 모형 행렬이 아니라 머리 뼈가 도니 게임이 머리 뼈의 앞과 오른쪽(월드)을 그리기마다 준다.
//   hairHighlightStrength, hairHighlightSecondaryStrength (기본 0 이면 끔) 를 주면 머리카락 이방성 하이라이트 두 겹을 더한다. (Kajiya-Kay 셈에 Scheuermann 의 접선 옮기기, 붕괴3rd 의 두 겹, 문턱 0.5 의 툰 띠)
//   접선은 노멀 맵과 같은 화면 미분 틀에서 머리카락 결을 따라 UV 의 v 쪽(hairTangentAxis "v", 기본)이나 u 쪽("u")이다. (모형에 접선 어트리뷰트가 없어도 된다, UV 는 노멀 맵과 같다)
//   첫째 겹은 hairHighlightColor [r, g, b] sRGB (기본 흰색), hairHighlightExponent (기본 80), hairHighlightShift (기본 0.1, 접선을 노멀 쪽으로 옮겨 띠를 결을 따라 옮김)이다.
//   둘째 겹은 hairHighlightSecondaryColor (기본 [1, 0.9, 0.8]), hairHighlightSecondaryExponent (기본 20), hairHighlightSecondaryShift (기본 -0.1)이다. hairHighlightFeather (기본 0.1) 는 띠 경계의 부드러움이다.
//   hairShiftTexture 는 R 을 텍셀마다 두 겹의 이동에 더하는 잡음이다. (0 ~ 1 을 -0.5 ~ 0.5 로, isColorData false) 해의 받는 몫과 해 빛색을 곱해 하이라이트에 더하니 specularScale 과 마스크 텍스처의 R 이 같이 곱해진다.
//   controlTexture 는 채널마다 다른 값을 묶은 컨트롤 텍스처다. (색 자료가 아니니 isColorData false, UV 는 노멀 맵과 같다) R 은 머리카락 하이라이트 이동 잡음, G 는 램프 줄 고르기(rampRowFromControl), B 는 시차 높이(isParallaxHeightFromControl), A 는 디졸브 마스크(dissolveMode mask)다.
//   hairShiftScale (기본 0 이면 끔) 은 R 잡음의 배다. (0 ~ 1 을 (R - 0.5) x 배로, 1 이면 hairShiftTexture 와 같은 화소) hairShiftTexture 는 controlTexture 의 R 과 hairShiftScale 1 과 같다.
//   controlTexture 를 주면 hairShiftTexture 는 쓰지 않는다. (한 유닛을 같이 쓴다, 유니티 HDRP Mask Map 처럼 채널을 한 장에 묶는 꼴)
//   그늘 색 텍스처, 얼굴 그림자 맵, 머리카락 하이라이트를 주지 않은 그리기는 기능 비트로 샘플러와 셈이 프로그램에서 빠져 화면과 비용이 그대로다.
//   rampRow (기본 0) 는 여러 줄 램프 텍스처(빛 묶음 setRampTexture 의 rowCount)에서 이 그리기가 읽을 확산 줄이다. (0 부터, 반올림하고 확산 줄 수 - 1 로 막는다, 반사 줄이 있으면 반사도 같은 줄)
//   rampRowFromControl (기본 false) 이 true 고 controlTexture 를 주면 텍셀마다 G x (확산 줄 수 - 1) 을 반올림한 줄을 읽는다. (rampRow 대신, 피부, 옷, 머리카락을 한 재질에서 다른 램프로, 붕괴3rd 의 Multi-Channel 2D Ramp)
//   한 줄 램프 텍스처나 램프 텍스처가 없는 빛 묶음이면 두 꼴 모두 화면에 닿지 않는다. 확산 줄이 둘 이상이거나 반사 줄이 있는 빛 묶음만 빛 기능 비트 rampRows 로, G 로 고르는 그리기만 기능 비트 rampRowControl 로 그 셈을 넣은 몸 변형으로 그린다.
//   specularRampOffsetStrength (기본 0) 는 반사 램프 좌표 옮김 세기다. 반사 램프(빛 묶음 setSpecularRamp 나 램프 텍스처의 반사 줄)를 쓰는 빛 묶음에서 maskTexture 의 A 를 (A x 2 - 1) x 세기로 블린 퐁 값에 더해 램프를 읽는다.
//   (언리얼 툰 프로필의 specular_ramp_offset_texture, A 는 shadeGradeStrength 와 같은 채널이다) 반사 램프를 쓰지 않는 빛 묶음이면 화면에 닿지 않는다.
//   vertexShadeOffsetChannel (ToonVertexDetailChannel 의 "x", "y", "z", "w", 기본 null 이면 끔) 을 주면 꼭짓점 무늬 칸(vertexDetail)의 그 채널 c 로 (c x 2 - 1) x vertexShadeOffsetScale (기본 1) 을
//   shadeOffset 처럼 빛을 받는 몫에 더한다. (0.5 는 그대로, 해, 채움 빛, 점광 모두, 길티기어 Xrd 의 꼭짓점 색 문턱)
//   vertexDiffuseChannel (기본 null 이면 끔) 을 주면 k = mix(1, 그 채널, vertexDiffuseStrength (0 ~ 1, 기본 1)) 로 해를 받는 몫(그림자를 곱하기 전) c 를 mix(1, c, k) 로 바꾼다.
//   (k 가 0 이면 늘 밝음, 붕괴3rd 의 꼭짓점 색 마스크로 얼굴 확산 줄이기, 얼굴 그림자 맵을 준 그리기는 얼굴 문턱으로 정한 몫에 건다) 채움 빛과 점광은 그대로다.
//   무늬 칸은 MeshBuilder.addPart 의 detail, MeshBuilder.writeVertexDetails, readGlbArrays 의 vertexColorUsage "detail"(COLOR_0 의 RGBA) 로 담는다.
//   무늬 칸을 쓰는 셰이더 조각(머티리얼)의 모형에는 이 채널을 고르지 않는다. 채널을 고른 그리기만 기능 비트 vertexShade 로 그 셈을 넣은 몸 변형으로 그린다. (문턱 배 0, 확산 세기 0 은 끈 것)
//   sunDirectionOverride [x, y, z] (기본 null 이면 끔, 빛이 나아가는 쪽) 를 주면 그 그리기의 해 방향을 덮는다. 해의 확산, 하이라이트, 머리카락 하이라이트, 림, 림 그늘, 얼굴 그림자 맵이 덮은 방향을 쓰고 해 그림자 맵은 진짜 해 그대로다.
//   sunDirectionSpace (ToonSunDirectionSpace.object 기본이면 모형 행렬의 3x3 을 곱함, view 면 카메라 공간, world 면 월드) 로 방향을 읽어 모형이나 카메라가 돌아도 같은 쪽을 밝게 둔다.
//   sunDirectionBlend (ToonSunDirectionBlend.replace 기본이면 덮은 방향, add 면 장면 해 방향(길이 1)에 덮은 방향(준 길이가 무게)을 더해 정규화) 로 합친다.
//   (길티기어 Xrd 의 캐릭터마다 빛 방향, 유니티 툰 셰이더의 내장 빛 방향, lilToon 의 ライト方向のオーバーライド, 명조의 캐릭터 빛 파이프라인) 렌더러가 그리기마다 월드 방향으로 셈해 올리고, 준 그리기만 기능 비트 sunOverride 로 그린다.
//   object 공간의 그리기는 자동 인스턴싱으로 묶지 않는다. drawMeshInstanced 는 첫 인스턴스의 행렬, drawMeshInstanceBuffer 는 단위 행렬로 셈한다. (인스턴스마다 돌리지 않는다)
//   matcapTexture 는 보기 공간 노멀로 읽는 매트캡이다. matcapStrength (기본 1), matcapBlend (ToonMatcapBlend.multiply 기본, add)
//   matcapBlur (기본 0) 는 매트캡을 읽는 밉 단계다. (흐림, 밉을 지은 텍스처(isMipmapped)만 흐려지고 밉이 없는 텍스처는 0 단계와 같다)
//   matcapUvScale (기본 1) 은 매트캡 UV 의 배다. (가운데 둘레로, 1 보다 크면 텍스처의 가운데 쪽만 읽어 크게 보인다) matcapUvRotation (기본 0, 라디안) 은 가운데 둘레로 UV 를 돌린다. (u 쪽에서 v 쪽으로)
//   isMatcapRollStabilized (기본 false) 가 true 면 천사 고리처럼 카메라 기울임만큼 되돌려 돌려 카메라를 기울여도 매트캡이 따라 돌지 않는다. isMatcapMaskInverted (기본 false) 가 true 면 매트캡 마스크(maskTexture 의 B)를 1 - B 로 쓴다. (마스크가 없으면 매트캡이 없다)
//   matcapNormalTexture 는 매트캡만 읽는 전용 노멀 맵이다. (접선 공간, isColorData false, 모형 노멀에 얹고 표면 노멀 맵과 따로) matcapNormalScale (기본 1) 은 그 xy 배, matcapNormalUvTransform [u 옮김, v 옮김, u 배, v 배] (기본 [0, 0, 1, 1]) 은 그 UV 옮김이다.
//   (유니티 툰 셰이더 MatCap 의 Blur Level, Scale, Rotate, Camera Rolling Stabilizer, Inverse MatCap Mask, 전용 노멀 맵) 매트캡 텍스처와 함께 기본값이 아닌 값을 준 그리기만 기능 비트 matcapTransform, matcapNormalTexture 로 그 셈을 넣은 몸 변형으로 그린다.
//   hatchingTexture 는 그늘 쪽에 얹는 해칭 무늬다. (색 자료가 아니니 isColorData false, 반복으로 짓는다, R 은 밝은 쪽 가까이, G, B, A 차례로 어두운 쪽) 해를 받는 몫 s 를 무늬 값 p(s) 와 hatchingStrength (0 ~ 1, 기본 1) 로 섞어 해의 램프 좌표로 쓴다.
//   p(s) 는 s 가 1 이상이면 1, hatchingLevels [r, g, b, a] (기본 [0.75, 0.5, 0.25, 0]) 의 자리에서 R, G, B, A 이고 사이는 선형으로 섞으며 a 아래는 A 다. hatchingScale (기본 1) 은 무늬를 읽는 메인 UV 의 배다.
//   (언리얼 툰 프로필의 shadow hatching pattern 꼴, 채움 빛과 점광은 그대로) 무늬를 주고 세기가 0 보다 큰 그리기만 기능 비트 hatching 으로 그 셈을 넣은 몸 변형으로 그린다.
//   parallaxScale (기본 0 이면 끔) 은 시선 방향으로 메인 UV 를 옮기는 시차 배다. (눈의 굴절처럼, 붕괴3rd 의 Eye Refraction, lilToon 의 視差マップ) 옮김은 접선 공간 시선의 xy x (높이 - parallaxOffset) x 배이고 parallaxOffset 의 기본은 0.5 다.
//   높이는 1 이고, isParallaxHeightFromControl (기본 false) 이 true 고 controlTexture 를 주면 그 B 다. 바탕색, 빛남, 노멀 맵, 마스크, 그늘 색, 컨트롤 텍스처, 해칭이 옮긴 UV 를 읽고 데칼은 제 UV 다. 0 이 아닌 배를 준 그리기만 기능 비트 parallax 로 그린다.
//   emissionScroll [u, v] (초당, 기본 [0, 0]) 와 emissionRotationSpeed (초당 라디안, 기본 0) 는 빛남 텍스처 UV 를 흐르게 하고 가운데 (0.5, 0.5) 둘레로 돌린다. isEmissionPingPong (기본 false) 이 true 면 그 시간을 0 에서 1 로 갔다 0 으로 2 초마다 접는다.
//   emissionColorShift [r, g, b] sRGB 와 emissionColorShiftSpeed (초당 라디안, 기본 0 이면 끔) 는 빛남 색에 mix(1, 색, 0.5 + 0.5 sin(시각 x 속도)) 를 곱한다. emissionViewShift [r, g, b] sRGB 와 emissionViewShiftAmount (0 ~ 1, 기본 0 이면 끔) 는 가장자리일수록 그 색을 곱한다.
//   시각은 setFrameTime 의 프레임 시각이다. (유니티 툰 셰이더의 Emission 애니메이션, 바탕색 UV 는 그대로) 흐름, 돌림, 시간 색, 시점 색 가운데 하나라도 켠 그리기만 기능 비트 emissionAnimation 으로 그린다.
//   outlineColor [r, g, b, a] sRGB 는 그 그리기의 껍데기 바깥선 색 (주지 않으면 setOutlineColor), outlineWidthScale (기본 1) 은 지은 굵기의 배다.
//   outlineOffsetZ (기본 0) 는 껍데기를 카메라에서 먼 쪽으로 미는 월드 길이다. (몸 앞으로 비치지 않게, 유니티 툰 셰이더의 Offset Z)
//   outlineVertexDepthScale (기본 1, 0 이면 끔) 은 껍데기 점마다의 깊이 밀기(MeshBuilder 의 outlineDepthOffsets, GLB 의 outlineDepthFromVertexColor 로 지은 outlineDepthData)에 곱해 outlineOffsetZ 에 더하는 배다.
//   안쪽 선의 점을 민 모형은 그 선이 몸 뒤로 묻혀 바깥 윤곽만 남는다. (CEDEC 2024 의 꼭짓점 깊이 밀기, 깊이 밀기가 있는 모형만 바깥선 갈래 outlineVertexDepth 로 그린다)
//   outlineWidthTexture (isColorData false) 는 바깥선 굵기 텍스처다. 껍데기 점의 UV 에 uvTransform 을 걸어 정점 셰이더가 R 을 읽어 굵기 배에 곱한다. (0 인 곳은 선이 없다, 유니티 툰 셰이더의 Outline Width Map)
//   outlineColorTexture (색 자료) 는 바깥선 색 텍스처다. 같은 UV 로 읽은 rgb 를 선 색에 곱한다. (lilToon 의 아웃라인 색 텍스처)
//   outlineBaseColorBlend (0 ~ 1, 기본 0 이면 끔) 는 몸의 바탕색(껍데기 점의 꼭짓점 색 x 인스턴스 틴트 x baseColorTexture, tintColor 와 tintAmount 는 몸과 같이)을 선 색에 섞는 몫이다.
//   outlineBaseColorMode (ToonOutlineBaseColorMode, 기본 multiply) 가 multiply 면 선 색 x mix(1, 바탕, 몫), replace 면 mix(선 색, 바탕 x outlineBaseColorScale (0 이상, 기본 1), 몫) 이다. 색 텍스처는 그 뒤 곱한다.
//   선형 색 공간은 선형 값, 감마 색 공간은 sRGB 값으로 셈하고 해 빛색 곱은 그대로다. 껍데기 점의 색과 UV 는 MeshBuilder 와 GLB 읽기가 몸에서 베낀다. (outlineColorData, outlineUvData)
//   셋 가운데 하나라도 켠 그리기만 그 바깥선 갈래(outlineWidthTexture, outlineColorTexture, outlineBaseColor)를 넣은 바깥선 프로그램으로 그린다. (끈 그리기는 지금 바깥선 그대로, readOutlineProgramSources)
//   dissolveMode (ToonDissolveMode, 기본 none 이면 끔) 와 dissolveAmount (0 ~ 1, 기본 0) 는 디졸브다. 모형이 녹아 사라지거나 나타난다. (진행 0 은 그대로, 1 은 모두 녹는다, lilToon 의 Dissolve)
//   디졸브 값 v 가 진행보다 작은 곳부터 녹는다. mask 는 controlTexture 의 A (다른 채널과 같은 UV, 시차는 빼고, 주지 않으면 흰색이라 진행 1 에서만 녹는다), uv 는 UV, position 은 모형 자리를 dissolveOrigin (기본 [0, 0, 0], uv 는 x, y 만) 에서
//   dissolveDirection (기본 [0, 1, 0], uv 는 x, y 만, 길이가 v 0 에서 1 까지의 거리, 길이 0 이면 기본값) 쪽으로 잰 몫 dot(자리 - 원점, 방향) / dot(방향, 방향) 이다. UV 는 정점의 UV 그대로다. (uvTransform 은 mask 만 건다)
//   모형 자리와 UV 는 모프, 머티리얼 정점 조각, 뼈대를 걸기 전의 처음 값이다. (움직이는 캐릭터에서도 무늬가 표면에 붙어 있고 몸, 바깥선, 그림자, 선의 판의 녹은 경계가 맞는다)
//   dissolveNoiseStrength (0 이상, 기본 0) 는 v 에 더하는 값 잡음의 세기((잡음 - 0.5) x 세기), dissolveNoiseScale (기본 8) 은 잡음 자리(mask 와 uv 는 UV, position 은 모형 자리)의 배다.
//   dissolveFeather (0 이상, 기본 0.01) 는 녹는 경계의 부드러움이다. 남김은 smoothstep(진행 - 부드러움, 진행 + 부드러움, v) 이고, 불투명한 그리기는 0.5 에서 끊고 비치는 그리기는 불투명도에 곱한다.
//   dissolveEdgeWidth (0 이상, 기본 0.05) 안은 바탕색을 dissolveColor ([r, g, b] sRGB, 기본 흰색, 틴트가 물들이지 않는다) 쪽으로 섞고 빛남에 그 색 x dissolveEmission (선형 배, 0 이상, 기본 1) 을 더한다. (진행에서 가장 세고 진행 + 경계 폭에서 0)
//   껍데기 바깥선, 해와 점광과 스포트라이트의 그림자, 화면 공간 바깥선과 모서리 어둠이 읽는 선의 판도 같은 자리에서 녹는다. 알파 시험과 LOD 교차 페이드와 같이 켜면 저마다 버린다. (알파 시험은 디졸브를 곱하기 앞의 불투명도로)
//   그림자를 바뀔 때만 다시 그리는 방식(ShadowUpdateMode.onChange)은 녹는 자리를 정하는 값(모드, 진행, 부드러움, 원점, 방향, 잡음, 마스크)이 바뀌면 다시 그린다. 디졸브를 켠 그리기만 갈래 dissolve 를 넣은 프로그램으로 그리고 끈 그리기는 그대로다. (툰과 LitMaterial, UnlitMaterial 이 모두 같은 값으로 녹는다)
//   angelRingTexture 는 천사 고리 텍스처다. u 는 보기 공간 노멀의 x, v 는 2 번 UV 의 y 와 보기 노멀의 y 를 angelRingOffsetV (기본 0.3) 로 섞은 것이다. (유니티 툰 셰이더의 Angel Ring)
//   angelRingColor [r, g, b] (선형 배, 기본 흰색), angelRingOffsetU (0 ~ 0.5, 기본 0), isAngelRingAlpha (기본 false 면 더하고 true 면 텍스처 알파로 덮는다)
//   천사 고리 UV 는 카메라 기울임만큼 되돌려 돌린다. (readCameraRoll, 유니티 툰 셰이더의 Camera Rolling Stabilizer, 카메라를 기울여도 고리는 머리에 붙어 있다)
//   morphWeights 는 모프 타깃 가중치다. (타깃 차례의 수 배열, 주지 않으면 모형의 기본 가중치, 아래 모프 타깃)
//   lodFade (-1 ~ 1, 기본 1) 는 LOD 교차 페이드 값이다. (LodGroup.getLevelFade 의 값을 그대로 준다, 1 보다 작으면 몸, 바깥선 껍데기, 그림자 깊이를 4x4 순서 디더로 지운다)
//   0 이상이면 디더 문턱이 lodFade 보다 작은 화소를, 음수면 문턱이 -lodFade 이상인 화소를 남긴다. 같은 크기의 x 와 -x 는 서로 엇갈린 화소를 남겨 두 단계가 겹치거나 비지 않는다.
//   인스턴스마다가 아니라 그리기마다의 값이다. (인스턴스 꼴은 그대로, 값이 다른 그리기는 자동 인스턴싱으로 묶지 않는다, 화면 공간 바깥선의 선의 판은 디더 없이 그린다)
//   lineId, hasScreenOutline, hasCreaseLine 은 ToonDrawQueue 가 화면 공간 바깥선에, depthRimStrength 는 후처리의 깊이 림(PostProcessStack.setDepthRim)에, screenReflection 은 화면 공간 반사(PostProcessStack.setScreenReflection)에 넘기는 값이다. (렌더러는 읽지 않는다)
//   worldOffset [x, y, z] 는 모형 행렬 앞에 거는 64 비트 월드 옮김이다. (월드 = 옮김 x 모형 행렬, 큰 좌표의 자리를 32 비트 행렬 밖에 든다, drawMeshInstanced 는 인스턴스마다 instance.worldOffset 도 받는다)
//   행렬에는 그 옮김에서 가까운 자리만 두고 큰 자리는 worldOffset 에 준다. (언리얼 5 큰 월드 좌표의 타일 자리와 상대 행렬 꼴) 영구 인스턴스 버퍼는 버퍼의 자리 전체에 건다.
//   lightmapIndex 는 장면 빛의 라이트맵 목록(LightEnvironment.setLightmaps)의 자리이고 lightmapScaleOffset [u 배, v 배, u 옮김, v 옮김] 은 그 안의 자리다. (없으면 받지 않는다, 기본 [1, 1, 0, 0], 굽는 도구가 물체마다 정한 값을 LightmapBake.readDrawOptions 가 준다, 유니티 lightmapIndex 와 lightmapScaleOffset)
//   isLightmapStatic 은 굽는 장면에 드는 물체인지다. (LightBakeScene 이 읽는다, 기본 false, 유니티 Contribute GI) 인스턴스 그리기는 물체마다 자리가 달라 라이트맵을 받지 않고, 라이트맵을 받는 그리기는 자동 인스턴싱으로 묶지 않는다.
//   probeAnchor([x, y, z] 나 Vector3)는 장면 빛의 프로브를 고를 월드 자리다. (주지 않으면 모형의 경계 구 가운데) 여러 모형으로 나뉜 캐릭터에 같은 자리를 주면 모든 부위가 같은 프로브를 받는다. (유니티 Anchor Override)
// - 카메라 상대 렌더링: setCameraRelativeRendering(true) 면 GPU 에 올리는 보기, 모형 행렬, 빛 자리, 그림자 행렬을 렌더 원점(getRenderOrigin)을 뺀 값으로 올린다. (유니티 HDRP 의 카메라 상대 렌더링)
//   beginFrameWithCamera 는 카메라 눈(Camera3D.getEyePosition, 64 비트)이 원점이고 보기는 돌림만 남긴 것(Camera3D.getRelativeViewProjectionMatrix)이다.
//   beginFrameWithMatrices 는 받은 보기 행렬에서 뽑은 눈이 원점이다. 해 그림자 패스는 ShadowMap 의 초점, 점광 그림자 칸은 그 빛의 자리가 원점이다.
//   빼기는 64 비트 수로 하고 32 비트로 줄이므로 원점에서 10^6, 10^7 떨어진 장면도 원점 둘레의 장면처럼 그린다. (모형 자리는 worldOffset 을 주어야 64 비트로 든다)
//   셰이더 조각이 읽는 surface.worldPosition 과 vertex.modelMatrix 는 렌더 원점에서 잰 자리다. 절대 월드 자리가 필요한 조각은 getRenderOrigin 을 머티리얼 유니폼으로 넘겨 더한다.
//   기본은 꺼짐이다. (켜면 원점 둘레에서도 행렬 셈의 차례가 달라 화소가 조금 다를 수 있다) beginFrame(보기와 투영, 렌더 원점) 으로 원점을 바로 줄 수도 있다.
// - 바깥선 껍데기(inverted hull): MeshBuilder 가 지은 껍데기의 바탕 자리와 미는 쪽(지은 굵기, 같은 자리의 노멀을 평균한 쪽)을 올리고, 셰이더가 outlineWidthScale 만큼 밀어 뒷면만 그린다.
//   setOutlineDistanceScale(기준 거리, 가장 작은 배, 가장 큰 배) 를 주면 카메라까지의 거리 / 기준 거리 를 굵기에 곱해 화면 굵기를 맞춘다. (원근만)
//   setOutlineFadeDistance(가까운 거리, 먼 거리) 를 주면 모형의 자리에서 카메라까지가 먼 거리에 다가갈수록 굵기가 0 이 된다. (smoothstep, 유니티 툰 셰이더의 Nearest, Farthest Distance)
//   껍데기 색은 빛 묶음의 outline 빛 색 쓰기가 켜져 있으면(기본) 해의 색을 곱한다. (세기가 1 이상이면 세기로 나눈 색, 유니티 툰 셰이더 바깥선과 같다)
// - 뼈대: writeSkinPose 가 셈한 본 행렬을 drawMesh 에 넘긴다. (TOON_MAXIMUM_JOINTS 까지)
// - 모프 타깃(블렌드 셰이프, glTF morph targets): 배열의 morphTargets(readGlbArrays 가 glTF 타깃의 위치와 노멀 델타를 읽고, 코드로는 MeshBuilder.addMorphTargets)를 createMesh 가 실수 텍스처로 올리고,
//   그리기 꼴의 morphWeights(타깃 차례의 가중치, 주지 않으면 모형의 기본 가중치 mesh.morphWeights)로 건다. 이름의 차례는 getMorphTargetIndex 로 찾는다. (TOON_MAXIMUM_MORPH_TARGETS 까지)
//   몸, 바깥선 껍데기, 그림자 깊이(해와 점광 아틀라스), 깊이 먼저 그리기, 화면 공간 바깥선의 선의 판(모서리 어둠이 읽는 판)이 모두 같은 모프를 뼈대보다 먼저 건다. (TOON_MORPH_GLSL, 엔진 MORPH_GLSL 과 같은 셈)
//   바깥선 껍데기는 몸 꼭짓점의 위치 델타만 받고 미는 쪽(지은 굵기의 쪽)은 그대로다. (껍데기가 이음매에서 갈라지지 않는다, 유니티 툰 셰이더가 꼭짓점 색이나 접선에 구운 바깥선 노멀을 쓰는 것과 같다)
//   모형에 모프 타깃이 없거나 쓰는 가중치가 모두 0 이면 모프를 넣기 전과 같은 프로그램으로 그려 화면과 비용이 그대로다. 모프 가중치를 준 그리기는 자동 인스턴싱으로 묶지 않는다.
// - GPU 인스턴싱: drawMeshInstanced 로 같은 모형 여럿을 인스턴스마다 행렬과 틴트로 한 번에 그린다. (몸과 바깥선 모두, 그릴 때마다 걸러서 올림)
// - 셰이더를 든 재질(LitMaterial, UnlitMaterial)을 material 에 주면 툰 대신 그 재질의 셰이더로 몸과 그림자 깊이를 그린다. (바깥선 껍데기는 없다)
//   빛 묶음의 장면 빛(해, 반구, 채움 빛, 점광과 스포트라이트, 안개)과 해 그림자, 점광 그림자, 모서리 어둠을 툰과 같이 받고, 그림자도 같이 드리운다. 툰 빛 반응(그늘 띠, 램프, 림, 매트캡)과 툰 텍스처 칸은 읽지 않는다.
//   그리기 꼴의 tintColor, tintAmount, emissiveColor, alpha, uvTransform, colorScale, softEdge, blendMode, alphaCutoff, isAlphaIgnored, cullMode, textures, lightSet, jointMatrices, morphWeights, lodFade, receivesShadow, receivesCharacterShadow, shadowExtinction 은 그대로 걸린다.
//   오래 두는 인스턴스는 createInstanceLayout 과 createInstanceBuffer 로 영구 버퍼를 짓고 drawMeshInstanceBuffer 로 그린다. (버퍼 전체의 경계로 통째 거름, 머티리얼 정점 조각이 사용자 어트리뷰트를 읽음)
//   고칠 때는 updateInstanceBuffer(전체) 나 updateInstanceBufferRange(일부, bufferSubData). 몸, 바깥선 껍데기, 그림자, 화면 공간 바깥선의 선의 판이 같은 GPU 버퍼를 같이 쓴다.
// - 화면 밖 거르기: 모형의 경계 구를 보기와 투영의 절두체에 대어 밖이면 그리지 않는다. (인스턴스는 하나씩 걸러 남은 것만 올린다)
// - 그림자: ShadowMap 에 beginShadowPass 와 drawMesh 로 드리우고, setShadow 로 받는다. (3x3 PCF, 치우침은 ShadowMap.setBias 의 텍셀 단위 값에 텍셀 크기와 기울기를 곱한다)
//   캐릭터만 담는 촘촘한 칸(ShadowMap.setCharacterShadowEnabled)은 beginCharacterShadowPass 와 drawMesh 로 드리우고, 그리기 꼴 receivesCharacterShadow 를 켠 그리기가 받는다. (해 그림자와 같은 텍스처의 다른 칸이라 샘플러가 늘지 않는다)
//   점광과 스포트라이트 그림자는 ShadowAtlas 에 beginShadowAtlasPass, 칸마다 setShadowAtlasTile 과 drawMesh 로 드리우고, setLocalShadows 로 받는다. (점광은 큐브 여섯 칸, 스포트라이트는 원근 한 칸)
//   그 빛의 받는 몫에 그림자를 곱해 그늘 램프에 넣는다. (해와 같은 꼴) castsShadow 가 true 인 점광만 칸을 받는다. (SHADOW_ATLAS_MAXIMUM_LIGHTS 까지)
//   그림자를 받지 않을 때도 두 그림자 유닛에 1x1 비교 깊이 텍스처를 묶는다. (sampler2DShadow 유닛에 깊이 텍스처가 없으면 맥 드라이버가 알리고, 색 텍스처가 묶여 있으면 WebGL 이 그리기를 거부한다)
// - HDR: setHdrOutput(true) 면 감마를 걸지 않은 선형 색을 낸다. 실수 렌더 타겟(ToonPostProcess)에 그리고 블룸과 톤매핑으로 마무리한다.
// - 사용: createMesh(arrays) → 매 프레임 beginFrame(보기와 투영) → drawMesh / drawMeshInstanced → endFrame() → 다 쓰면 deleteMesh.
//   beginFrame 이 앞의 그리기 상태(섞기, 깊이, 면 가리기, 프로그램, 버텍스 어레이)를 적어 두고 깊이 시험과 면 가리기를 켜며, endFrame 이 적어 둔 상태로 돌린다.
//   (엔진 2D 그리기 사이에 끼울 때, 그 전에 Graphic.flushBatch)
//   beginFrameWithMatrices(보기, 투영) 는 두 행렬로 시작한다. (직교 원 행렬 카메라) 카메라의 자리와 보기 돌림(하이라이트, 림, 소프트 엣지, 매트캡)은 보기와 투영에서 읽는다.
// - 프로그램마다 프레임 값(보기와 투영, 카메라, 그림자, HDR)과 빛 묶음은 바뀔 때만 올린다. 그리기마다 바뀌는 값(모형 행렬, 틴트, 텍스처)만 매번 올린다.
// - readProgramSources(material, instanceLayout) 로 ShaderWarmer 에 넘길 소스를 준다.
// - 노드 사각형 안에 그리기: setScreenRect(x, y, 너비, 높이) 를 주면 beginFrame 이 보기와 투영의 클립 공간을 그 사각형으로 옮기고 가위로 밖을 자른다.
//   사각형은 beginFrame 때의 뷰포트(보통 드로잉 버퍼 전체) 안의 픽셀이고 왼쪽 위가 원점이다. (2D 노드의 draw 에서 graphic.getTransformMatrix 로 셈한 자리)
//   화면 밖 거르기는 옮기기 전의 절두체로 한다. endFrame 이 가위를 푼다. 카메라의 가로 세로 비는 사각형의 비로 맞춘다. (Camera3D.setAspectRatio)
// - beginFrameWithCamera(Camera3D) 는 카메라의 보기와 투영으로 beginFrame 을 부른다. 2D 표시(Camera3D.projectToView)와 같은 카메라를 쓴다.
// - drawMeshOutline 은 바깥선 껍데기만 그린다. (ToonDrawQueue 가 불투명한 몸을 다 그린 뒤 바깥선을 몰아 그릴 때, 그린 수는 세지 않는다)
// - 텍스처: createTexture(그림이나 { width, height, data }, { isMipmapped, isRepeated, isFiltered, isColorData }) 로 RGBA 텍스처를 짓는다. UV (0, 0) 이 그림의 왼쪽 위다. (glTF 와 같음)
//   그림 파일의 바이트나 주소는 createTextureAsync 로 주 스레드 밖에서 풀고 큰 그림은 여러 프레임에 나눠 올린다.
//   GPU 압축 텍스처(KTX2 의 BC, ASTC, ETC2)는 createCompressedTexture 로 풀지 않고 올린다. (createTextureAsync 도 KTX2 바이트를 받는다)
// - 색 공간: 생성의 options.colorSpace(기본은 엔진의 EngineConfiguration.colorSpace, 엔진이 없으면 gamma)로 정하고 바뀌지 않는다. (getColorSpace)
//   gamma(기본): 넘기는 색(꼭짓점 색, 틴트, 빛남 색, 데칼 색, 바깥선 색)과 색 텍스처는 sRGB 이고 바탕색, 틴트, 데칼은 sRGB 로 곱하고 섞은 뒤 pow(색, 2.2) 로 선형으로 바꿔 빛을 셈한다.
//     화면에 낼 때 pow(1 / 2.2) 를 건다. (HDR 출력이면 선형 그대로)
//   linear: 색 텍스처를 sRGB 형식으로 올려 GPU 가 선형으로 풀고, 넘기는 색은 sRGB 표준 곡선(IEC 61966-2-1)으로 선형으로 바꿔 곱하고 섞는다. 화면에 낼 때 같은 곡선으로 sRGB 로 바꾼다.
//     셰이더 소스마다 #define VANILLA_COLOR_SPACE_LINEAR 1 이 들어간다. (ToonPostProcess, ToonScreenOutline 도 같은 값으로 짓는다)
// - 텍스처 유닛: 점광 그림자 아틀라스 0, 램프 1, 매트캡 2, 해 그림자 3, 바탕색 4, 빛남 5, 데칼 6, 천사 고리 7, 머티리얼 8 ~ 15. 유닛 0 의 묶음은 beginFrame 이 적어 두고 endFrame 이 돌린다.
//   몸 조각 셰이더 하나가 쓰는 샘플러는 TOON_MAXIMUM_SOLID_SAMPLERS(16, WebGL2 의 MAX_TEXTURE_IMAGE_UNITS 최솟값) 안이어야 한다. 머티리얼 텍스처(유니폼 조각의 sampler 선언)와 그 그리기가 켠 내장 샘플러를 더해
//   넘는 그리기는 기기와 상관없이 짓지 않고 건너뛰며(그림자, 바깥선, 몸) 엔진 오류 길로 무엇이 몇 개인지 한 번 알린다. 모든 갈래를 켠 몸은 내장 13 개(모서리 어둠이면 14 개)라
//   그 몸이 넘는 머티리얼은 몸을 그리기마다 켠 갈래만 지어 그린다. (readToonSolidSamplerCount 로 미리 센다)
//   유닛마다 묶인 텍스처가 같으면 묶지 않고, 고른 유닛도 그리기마다 0 으로 되돌리지 않는다. (고른 유닛은 endFrame 이 돌린다, 단계 콜백과 onBeforeDraw 에는 유닛 0 을 고른 채 넘긴다)
// - 2 번 UV: 배열에 uv1Data 가 있으면 vertexUv 가 (UV, 2 번 UV) 넷이다. 셰이더 조각은 ToonSurface.uv1 로 읽는다. (없으면 (0, 1))
// - 빛 색 쓰기(setLightColorUsage), 그늘 쪽 림(setShadeRimLight), 빛 세기 막기(setLightIntensityLimited)는 빛 묶음(ToonLightSet)에 둔다.
// - 림 그늘(setRimShade)은 가장자리의 확산을 그늘처럼 어둡게, 역광(setBacklight)은 해가 뒤에 있을 때 가장자리에 빛을 더한다. 켠 빛 묶음만 빛 기능 비트 rimShade, backlight 로 그 셈을 넣은 몸 변형으로 그린다. (셈은 ToonLightResponse 머리말)
// - 매트캡 전용 노멀 맵은 유닛 23, 해칭 무늬는 유닛 24 다. (그 갈래를 넣은 몸만 쓴다, 시차 높이는 컨트롤 텍스처 유닛 21 의 B)
//==============================================================================
/**
 * @example <caption>해와 바깥선 색을 정해 그린 뒤 통계를 읽고 치우기</caption>
 * import { ToonRenderer, MeshBuilder, createCapsuleGeometry, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * renderer.setLight([-0.4, -1, -0.3], [1, 0.96, 0.9], [0.45, 0.5, 0.6], [0.25, 0.22, 0.2]);
 * renderer.setOutlineColor([0.1, 0.06, 0.08, 1]);
 * const builder = new MeshBuilder();
 * builder.addPart(createCapsuleGeometry(0.3, 0.6, 8, 16), Matrix4.createIdentity(), "#a0d0a0", { outlineWidth: 0.02 });
 * const mesh = renderer.createMesh(builder.readArrays());
 * webGL2RenderingContext.clearColor(0.9, 0.9, 0.95, 1);
 * webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT | webGL2RenderingContext.DEPTH_BUFFER_BIT);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
 * renderer.drawMesh(mesh, Matrix4.createIdentity());
 * renderer.drawMesh(mesh, Matrix4.createTranslation(0, 0, 50));
 * renderer.endFrame();
 * const statistics = renderer.getFrameStatistics();
 * if (statistics.drawnObjectCount !== 1 || statistics.culledObjectCount !== 1) {
 * 	throw new Error("unexpected statistics");
 * }
 * renderer.deleteMesh(mesh);
 * renderer.destroy();
 */
export class ToonRenderer extends Renderer3D {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Map<string, object | null> } */ #programSets; // "머티리얼 번호/인스턴스 꼴 번호" → { solid, outline, depth } (짓지 못했으면 null)
	/** @private @type { object | null } */ #defaultProgramSet = null; // 기본 프로그램 칸. (readDefaultProgramSet, 짓기를 미룬 렌더러는 툰으로 처음 그릴 때 짓는다)
	/** @private @type { ShaderProgramCache } */ #programCache; // 툰 셰이더(vanilla/toon) 프로그램의 맡긴 짓기, 비동기 짓기, 샘플러 한도 알림. (맡긴 짓기는 프로그램 칸의 열쇠 → 몸, 바깥선, 깊이 순서, 기능 갈래 몸의 열쇠 → 몸 하나)
	/** @private @type { WebGLTexture } */ #emptyShadowTexture; // 그림자를 받지 않을 때 그림자 유닛에 묶는 1x1 비교 깊이 텍스처. (깊이 1 이라 늘 빛을 받음)
	/** @private @type { WebGLTexture } */ #whiteTexture; // 텍스처를 주지 않은 바탕색, 빛남, 데칼 유닛에 묶는 1x1 흰 텍스처.
	/** @private @type { ToonLightSet } */ #lightSet; // 기본 빛 묶음.
	/** @private @type { WeakMap<object, object> } */ #skinnedOptionsTable = new System.WeakMap(); // drawSkinnedModel 이 드로어블마다 다시 쓰는 꼴. (드로어블의 공통 길 모형 → 꼴 객체)
	/** @private @type { Array<object> } */ #skinnedDrawList = []; // drawSkinnedModel 이 드로어블을 차례 맞추는 칸. ({ mesh, options, renderQueue }, 다시 쓴다)
	/** @private @type { boolean } */ #isInstancingReported = false; // 스킨 모형의 드로어블을 인스턴스로 그리려 한 것을 알렸는지.
	/** @private @type { Array<number> } */ #outlineColor; // 바깥선 색. (sRGB, 알파)
	/** @private @type { boolean } */ #isHdrOutput; // 선형 색을 낼지.
	/** @private @type { ToonLightSet | null } */ #featureLightSet = null; // 기능 비트를 셈한 빛 묶음과 판 번호와 비트. (readFeatureMask)
	/** @private @type { number } */ #featureLightVersion = -1;
	/** @private @type { number } */ #featureLightMask = 0;
	/** @private @type { number } */ #drawBoundsKind = DRAW_BOUNDS_UNKNOWN; // 다음 drawWithCount 가 물체별 빛 목록에 쓸 경계. (DRAW_BOUNDS_*, 부르는 쪽이 정하고 drawWithCount 가 읽자마자 모름으로 되돌린다)
	/** @private @type { object | null } */ #shadowInput; // 받을 그림자. (applyShadowInput 이 짓고 writeShadowInputValues 가 판의 값으로 채운다)
	/** @private @type { object | null } */ #textureShadowInput = null; // 판이 없을 때 받을 그림자. (깊이 텍스처와 행렬로 받은 것이나 빈 것, writeTextureShadowInput, 부르는 쪽의 상태로 그리는 패스를 연 렌더러만)
	/** @private @type { boolean } */ #isPlainDrawing = false; // 지금 그리기가 꼴 없는 그리기인지. (isPlainDraw, 그리기마다 drawWithCount 가 정한다)
	/** @private @type { WebGLTexture | null | undefined } */ #directFirstTexture = undefined; // 부르는 쪽의 상태로 그리는 패스가 끝에 유닛 0 에 되돌릴 텍스처. (점광 그림자를 받거나 툰 재질을 그려 유닛 0 에 깊이를 묶는 패스만, 아니면 undefined)
	/** @private @type { object | null } */ #directPass = null; // 부르는 쪽의 상태로 그리는 패스의 값. (beginDirectPass, 아니면 null)
	/** @private @type { string } */ #shadowFilter; // 해 그림자 거르기. (ShadowFilter, 처음 pcf3x3)
	/** @private @type { boolean } */ #isShadowEnabled; // 해 그림자를 받는지. (품질 항목 shadowEnabled, 꺼지면 setShadow 로 받은 그림자를 읽지 않는다)
	/** @private @type { boolean } */ #isLocalShadowEnabled; // 점광과 스포트라이트 그림자를 받는지. (품질 항목 localShadowEnabled)
	/** @private @type { boolean } */ #isShadowExtinctionEnabled; // 그림자 꿰뚫음을 거는지. (품질 항목 shadowPenetration, 꺼지면 그리기 꼴의 shadowExtinction 을 무시한다)
	/** @private @type { boolean } */ #isShadowExtinctionQualityFollowing; // 그림자 꿰뚫음이 품질 항목 shadowPenetration 을 따르는지.
	/** @private @type { boolean } */ #isShadowFilterQualityFollowing; // 거르기가 품질 항목 shadowFilter 를 따르는지. (처음 따름, setShadowFilter 를 부르면 끈다)
	/** @private @type { boolean } */ #isShadowEnabledQualityFollowing; // 해 그림자 받기가 품질 항목 shadowEnabled 를 따르는지.
	/** @private @type { boolean } */ #isLocalShadowEnabledQualityFollowing; // 점광 그림자 받기가 품질 항목 localShadowEnabled 를 따르는지.
	/** @private @type { number } */ #featureQualityMask = 0; // 덜어 낼 기능 비트. (품질 항목 toonFeatureMask 꼴, 그리기 낱말 비트 x 4194304 + 빛 낱말 비트, 0 이면 덜지 않음)
	/** @private @type { number } */ #qualityDrawFeatureMask = 0; // 덜어 낼 그리기 낱말. (readQualityFeatureMasks)
	/** @private @type { number } */ #qualityLightFeatureMask = 0; // 덜어 낼 빛 낱말. (readQualityFeatureMasks)
	/** @private @type { boolean } */ #isFeatureMaskQualityFollowing = true; // 덜 기능이 품질 항목 toonFeatureMask 를 따르는지.
	/** @private @type { number } */ #appliedQualityChangeSerial; // 마지막으로 건 품질 설정의 바뀜 차례 번호. (-1 이면 다음에 건다)
	/** @private @type { WebGLSampler | null } */ #shadowDepthSampler; // PCSS 가 해 그림자 유닛을 날 깊이로 읽을 때 묶는 샘플러 객체. (처음 쓸 때 짓는다)
	/** @private @type { object | null } */ #ambientOcclusionInput; // 모서리 어둠. ({ texture, origin [x, y] 이번 프레임 뷰포트의 왼쪽 아래, directLightingStrength 직접 빛에 미치는 몫 }, null 이면 기본 몸 프로그램)
	/** @private @type { Float32Array } */ #instanceData; // 인스턴스 올리기 칸. (모자라면 늘린다)
	/** @private @type { Float32Array } */ #shadePositionValues; // 그늘 램프 유니폼 올리기 칸.
	/** @private @type { Float32Array } */ #shadeFeatherValues;
	/** @private @type { Float32Array } */ #shadeColorValues;
	/** @private @type { Float32Array } */ #specularPositionValues; // 반사 램프 유니폼 올리기 칸.
	/** @private @type { Float32Array } */ #specularFeatherValues;
	/** @private @type { Float32Array } */ #specularColorValues;
	/** @private @type { Array<number> } */ #outlineDistanceScale; // 껍데기 바깥선의 거리 배. ([기준 거리 (0 이면 끔), 가장 작은 배, 가장 큰 배])
	/** @private @type { Array<number> } */ #outlineFadeDistance; // 껍데기 바깥선이 사라지는 거리. ([가까운 거리 (지은 굵기), 먼 거리 (0), 먼 거리가 가까운 거리 이하면 끔])
	/** @private @type { number } */ #receivedShadowVersion = 0; // 마지막으로 받은 기본 장면 빛의 그림자 판 번호. (LightEnvironment.getShadowVersion)
	/** @private @type { object | null } */ #localShadowInput; // 받을 점광과 스포트라이트 그림자. ({ shadowAtlas, receivedVersion, depthTexture, lights, gridSize, tileSize, texelSize, strength })
	/** @private @type { Array<object> } */ #batchSlots; // 자동 인스턴싱 묶음 자리. ({ buffer, values, count, serial (값을 올릴 때마다 오르는 번호), vertexArrays }, 그리기 줄이 프레임마다 같은 차례로 고르고 값이 같으면 다시 올리지 않는다)
	/** @private @type { Array<object> } */ #shadowBatchSlots; // 그림자 패스의 묶음 자리.
	/** @private @type { WebGLStateCache } */ #stateCache; // 컨텍스트의 GL 상태 기억. (같은 프로그램, 텍스처, 버텍스 어레이, 감김을 다시 걸지 않을 때 묻는다)
	/** @private @type { WeakMap<ShaderProgram, Map<string, object>> } */ #uniformSlotTable; // 프로그램마다 유니폼 이름별 위치와 마지막으로 올린 값.
	/** @private @type { number } */ #uniformSerial; // 올린 유니폼 값이 아직 맞는 판 번호. (바뀌면 모든 프로그램의 기억한 값을 잊는다)
	/** @private @type { ShaderProgram | null } */ #slotTableProgram; // 마지막으로 찾은 유니폼 칸 표의 프로그램. (같은 프로그램이 이어지면 표를 다시 찾지 않는다)
	/** @private @type { Map<string, object> | null } */ #slotTable;
	/** @private @type { Float32Array } */ #batchModelElements; // drawMeshBatch 의 첫 인스턴스 행렬 칸. (다시 쓴다)
	/** @private @type { WeakMap<object, object> } */ #maskedMaterialBlocks = new System.WeakMap(); // 재질 블록 → 품질 덜기가 지운 갈래를 끈 블록. ({ featureMask, block }, readMaskedMaterialBlock)
	/** @private @type { object } */ #outlineBlocks; // 바깥선 껍데기의 블록 갈래.
	/** @private @type { Map<string, object | null> } */ #meshPrograms = new System.Map(); // 셰이더를 든 재질의 프로그램. (ShaderProgramCache.readProgramKey → 프로그램 칸, 짓지 못했으면 null)
	/** @private @type { Map<string, object | null> } */ #fakeShadowPrograms = new System.Map(); // 가짜 그림자 프로그램. (ShaderProgramCache.readProgramKey → 프로그램 칸, 처음 쓸 때 짓는다, 짓지 못했으면 null)
	/** @private @type { object | null } */ #lastFakeShadowProgram = null; // 마지막으로 찾은 가짜 그림자의 요청과 프로그램 칸. (같은 요청이 이어지면 열쇠 글을 짓지 않는다)
	/** @private @type { object | null } */ #hairShadowDraw = null; // 앞머리 그림자를 그리는 걸음. (beginHairShadowDraws 의 인자, 아니면 null)
	/** @private @type { HairShadowTarget | null } */ #hairShadowTarget = null; // 머리카락 깊이 판. (화면 공간 앞머리 그림자를 처음 그릴 때 짓는다)
	/** @private @type { object | null } */ #lastMeshProgram = null; // 마지막으로 찾은 것의 요청과 프로그램 칸. (같은 요청이 이어지면 열쇠 글을 짓지 않는다)
	/** @private @type { WeakMap<object, object> } */ #meshMaterialStates = new System.WeakMap(); // 재질 → 재질 낱말과 텍스처 목록. ({ version, shader, keywordMask, textureList }, 바뀜 차례 번호가 다르면 다시 읽는다)
	/** @private @type { WeakMap<Shader, object> } */ #meshShaderTables = new System.WeakMap(); // 셰이더 → 장면 키워드 비트와 샘플러 유닛. (readMeshShaderTable)
	/** @private @type { Set<string> } */ #unlistedProgramKeys = new System.Set(); // 점광 번호 목록을 넣어 짓지 못해 보통 몸으로 그리는 프로그램의 열쇠. (readMeshProgramEntry)
	/** @private @type { PointLightList | null } */ #pointLightList = null; // 물체마다의 점광 번호 목록. (점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많은 장면을 처음 그릴 때 짓는다)
	/** @private @type { Map<object, object> } */ #meshPointLights = new System.Map(); // 모형 → drawMeshInstanced 의 인스턴스마다 점광 번호. ({ pointLightBuffer, pointLightVertexArray })
	/** @private @type { Float32Array } */ #pointLightListData = new System.Float32Array(0); // 인스턴스마다의 점광 번호를 올릴 칸. (다시 쓴다)
	/** @private @type { EnvironmentBlockBuffer | null } */ #environmentBlockBuffer = null; // 환경광 블록과 반사 큐브맵의 묶음. (환경맵을 받는 그리기가 처음 생길 때 짓는다)
	/** @private @type { SkyRenderer | null } */ #skyRenderer = null; // 배경 하늘 그리기. (처음 그릴 때 짓는다)
	/** @private @type { Float32Array } */ #reflectionProbeValues = new System.Float32Array(REFLECTION_PROBE_FLOAT_COUNT * 2); // 반사 프로브 둘의 셰이더 값. (다시 쓴다)
	/** @private @type { Float32Array } */ #lightProbeValues = new System.Float32Array(36); // 물체 자리의 라이트 프로브 값. (다시 쓴다)
	/** @private @type { WebGLTexture | null } */ #boundReflectionProbeTexture = null; // 지금 프로브 유닛에 묶은 배열 텍스처.
	/** @private @type { boolean } */ #isProbeBatch = false; // 다음 drawWithCount 가 자동 인스턴싱 묶음인지. (같은 프로브를 고르는 것끼리 묶여 첫 인스턴스만 본다)
	/** @private @type { Array<number> } */ #ambientOcclusionColor = [0, 0, 0]; // 모서리 어둠의 색. (선형, 기본 검정, 텍스처를 풀면 처음 값)
	/** @private @type { boolean } */ #isAmbientOcclusionMultiBounce = false; // 모서리 어둠이 바탕색으로 물드는지. (다중 반사)
	/** @private @type { string } */ #meshBodyPass = ShaderPass.forward; // 셰이더를 든 재질의 몸을 그리는 패스. (그리기 줄이 표면 아래 흐림의 판에 그리는 동안만 subsurface)
	/** @private @type { boolean } */ #isReflectionShareWritten = false; // 셰이더를 든 재질의 몸이 화면 공간 반사가 바꿀 몫을 알파에 적는지. (그리기 줄이 반사하는 불투명한 그리기마다 켜고 끈다)
	/** @private @type { object | null } */ #captureState = null; // 프로브를 찍는 프레임이 끝나면 되돌릴 값. ({ isHdrOutput, ambientOcclusionInput, screenRect })
	/** @private @type { boolean } */ #isBackfaceCapture = false; // 막힌 프로브를 가리려고 뒷면만 그리는 프레임인지.
	/** @private @type { object | null } */ #lastProgramKey; // 마지막으로 찾은 프로그램 셋의 머티리얼과 인스턴스 꼴. ({ material, instanceLayout, programSet })
	/** @private @type { Float32Array } */ #morphWeightValues; // 모프 가중치를 vec4 칸에 맞춰 채우는 자리. (TOON_MAXIMUM_MORPH_TARGETS 개, 넘는 칸은 0)
	/** @private @type { Float32Array } */ #shiftedModelElements = new System.Float32Array(16); // 렌더 원점과 worldOffset 으로 옮긴 모형 행렬 칸. (다시 쓴다)
	/** @private @type { Float64Array } */ #instanceBufferOffset = new System.Float64Array(3); // 영구 인스턴스 버퍼 그리기의 worldOffset. (렌더 원점을 빼지 않은 것)
	/** @private @type { Float64Array } */ #instanceBufferShift = new System.Float64Array(3); // 영구 인스턴스 버퍼 그리기의 월드 옮김. (drawMeshInstanceBuffer 가 정한다)
	/** @private @type { Float32Array | null } */ #instanceValues = null; // 지금 그리는 인스턴스 버퍼의 유니폼 값. (행렬 조각이 있는 꼴만, uploadDrawUniforms 가 올린다)
	/** @private @type { boolean } */ #hasInstanceBufferShift = false; // 영구 인스턴스 버퍼 그리기에 옮김이 있는지.
	/** @private @type { boolean } */ #isInstanceOriginWritten = false; // instanceOrigin 유니폼에 0 아닌 값을 쓴 적이 있는지. (쓴 뒤로는 다른 인스턴스 그리기에서 0 으로 되돌린다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 WebGL2 렌더링 컨텍스트.
	 * @param { object | null } [options] - { colorSpace (ColorSpace, 기본은 엔진의 색 공간 EngineConfiguration.colorSpace, 엔진이 없으면 gamma), isToonProgramDeferred (참이면 툰의 기본 프로그램 셋을 생성 때 짓지 않고 툰으로 처음 그릴 때 짓는다, 셰이더를 든 재질만 그리는 렌더러, 기본 false), ownerName (알림 글의 앞에 붙일 이름) }
	 */
	constructor(webGL2RenderingContext, options = null) {
		super(webGL2RenderingContext, options);
		this.#stateCache = WebGLStateCache.attach(webGL2RenderingContext);
		this.#uniformSlotTable = new System.WeakMap();
		this.#uniformSerial = 1;
		this.#slotTableProgram = null;
		this.#slotTable = null;
		this.#batchModelElements = new System.Float32Array(16);
		this.#outlineBlocks = createBlockCache(OUTLINE_BLOCK_BINDING, OUTLINE_BLOCK_FLOAT_COUNT);
		this.#lastProgramKey = null;
		this.#programSets = new Map();
		this.#programCache = new ShaderProgramCache(webGL2RenderingContext);
		this.#emptyShadowTexture = this.createEmptyShadowTexture();
		this.#whiteTexture = this.createTexture({ width: 1, height: 1, data: new System.Uint8Array([255, 255, 255, 255]) }, { isMipmapped: false });
		if (options === null || options.isToonProgramDeferred !== true) {
			this.readDefaultProgramSet();
		}
		this.#lightSet = new ToonLightSet();
		this.#outlineColor = [0.05, 0.05, 0.08, 1];
		this.#isHdrOutput = false;
		this.#shadowInput = null;
		this.#shadowFilter = ShadowFilter.pcf3x3;
		this.#isShadowEnabled = true;
		this.#isLocalShadowEnabled = true;
		this.#isShadowExtinctionEnabled = true;
		this.#isShadowExtinctionQualityFollowing = true;
		this.#isShadowFilterQualityFollowing = true;
		this.#isShadowEnabledQualityFollowing = true;
		this.#isLocalShadowEnabledQualityFollowing = true;
		this.#appliedQualityChangeSerial = -1;
		this.#shadowDepthSampler = null;
		this.#ambientOcclusionInput = null;
		this.#instanceData = new System.Float32Array(TOON_INSTANCE_FLOAT_COUNT * 64);
		this.#shadePositionValues = new System.Float32Array(TOON_MAXIMUM_BAND_STEPS);
		this.#shadeFeatherValues = new System.Float32Array(TOON_MAXIMUM_BAND_STEPS);
		this.#shadeColorValues = new System.Float32Array(TOON_MAXIMUM_BAND_STEPS * 3);
		this.#specularPositionValues = new System.Float32Array(TOON_MAXIMUM_SPECULAR_RAMP_STEPS);
		this.#specularFeatherValues = new System.Float32Array(TOON_MAXIMUM_SPECULAR_RAMP_STEPS);
		this.#specularColorValues = new System.Float32Array(TOON_MAXIMUM_SPECULAR_RAMP_STEPS * 3);
		this.#outlineDistanceScale = [0, 0.5, 4];
		this.#outlineFadeDistance = [0, 0];
		this.#localShadowInput = null;
		this.#batchSlots = [];
		this.#shadowBatchSlots = [];
		this.#morphWeightValues = new System.Float32Array(MORPH_WEIGHT_VECTOR_COUNT * 4);
	}

	//==============================================================================
	// 툰의 기본 프로그램 칸 꺼내기. (몸, 바깥선, 그림자 깊이, 처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @returns { object } 프로그램 칸.
	 * @private
	 */
	readDefaultProgramSet() {
		if (this.#defaultProgramSet === null) {
			this.#defaultProgramSet = this.createProgramSet(null, null);
			this.#programSets.set(this.readProgramKey(null, null, false), this.#defaultProgramSet);
		}
		return this.#defaultProgramSet;
	}

	//==============================================================================
	// 셰이더 소스 반환. (ShaderWarmer 로 미리 링크할 때, 머티리얼과 인스턴스 꼴이 없으면 기본 프로그램)
	//==============================================================================
	/**
	 * @static
	 * @param { ToonMaterial | null } [material] - 셰이더 조각을 끼울 머티리얼. (기본 null)
	 * @param { ToonInstanceLayout | null } [instanceLayout] - 인스턴스 꼴. (기본 null)
	 * @param { boolean } [isAmbientOcclusion] - 모서리 어둠을 켠 프레임의 몸 프로그램인지. (기본 false, setAmbientOcclusionTexture 로 텍스처를 건 프레임은 이 몸 프로그램을 쓴다)
	 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, 렌더러가 짓는 것과 같은 값을 준다)
	 * @param { boolean } [isMorphed] - 모프 타깃(TOON_MORPH_GLSL)을 넣은 프로그램인지. (기본 false, 모프 가중치를 쓰는 그리기는 이 프로그램으로 그린다)
	 * @param { number } [featureMask] - 몸의 그리기 낱말. (기본 -1 이면 모든 갈래를 켠 몸, 렌더러가 그리기 꼴로 정하는 기능 비트와 같은 값을 주면 렌더러가 그 그리기에 짓는 몸과 같은 소스다)
	 *   비트 i 는 baseTexture, emissiveTexture, decalTexture, matcap, angelRing, shadow, normalMap, boxProjection, maskTexture, shadeColorTexture, faceShadowTexture, hairHighlight, hairShiftTexture, alphaTest 차례이고, 1073741824 는 모프 타깃이다. (모프 비트가 있으면 isMorphed 와 같다, alphaTest 는 alphaCutoff 를 준 그리기)
	 *   16384 는 LOD 교차 페이드 디더다. (있으면 몸, 바깥선, 그림자 깊이 소스 모두 디더를 넣은 칸의 것, 꼴의 lodFade 가 1 보다 작은 그리기)
	 *   32768 은 shadeGrade, 65536 은 maximumBrightness, 131072 는 vertexShade, 262144 는 sunOverride, 524288 은 rampRowControl, 1048576 은 matcapTransform, 2097152 는 matcapNormalTexture, 4194304 는 hatching, 8388608 은 parallax, 16777216 은 emissionAnimation 이다.
	 *   33554432 는 dissolve 다. (디졸브를 켠 그리기, 몸만이 아니라 바깥선과 그림자 깊이 소스에도 디졸브가 들어간다)
	 *   67108864 는 characterShadow (캐릭터 칸이 있는 그림자 판을 받는 그리기), 134217728 은 shadowExtinction (0 보다 큰 shadowExtinction 을 준 그리기) 이다. 둘 다 shadow 를 켠 때만 들어간다.
	 *   268435456 은 surfaceCoverage 다. (back 이 아닌 cullMode 로 그리거나, isAlphaIgnored 로 바탕 텍스처의 알파를 읽지 않는 그리기)
	 *   536870912 는 uvMotion 이다. (uvMotion 을 준 그리기)
	 *   (켤 때만 몸 소스에 셈을 더하는 갈래, 꼴의 shadeGradeStrength 와 maskTexture, maximumBrightness, vertexShadeOffsetChannel 이나 vertexDiffuseChannel, sunDirectionOverride, rampRowFromControl 과 controlTexture,
	 *   matcapTexture 와 기본값이 아닌 matcapBlur, matcapUvScale, matcapUvRotation, isMatcapRollStabilized, isMatcapMaskInverted, matcapTexture 와 matcapNormalTexture 를 준 그리기, hatchingTexture, 0 이 아닌 parallaxScale, 빛남 흐름, 돌림, 시간 색, 시점 색을 준 그리기, 두 매트캡 갈래는 matcap 과 같이 켤 때만 들어간다)
	 * @param { number } [lightFeatureMask] - 몸의 빛 낱말. (기본 0, featureMask 가 0 이상일 때만 본다, 비트 i 는 rampTexture, shadeStops, rim, shadeRim, intensityLimit, pointSpot, pointDecay, pointRange, pointLights, specular, softShadow, shadowCompare, rampRows, specularRamp, rimShade, backlight, environmentDiffuse, lightProbeDiffuse, lightmapDiffuse, lightmapDirection, ambientOcclusionColor, rimLift 차례, pointLights 는 셰이더에 넘기는 점광이 있을 때, specular 는 하이라이트 세기가 0 보다 클 때)
	 *   4096 은 rampRows, 8192 는 specularRamp, 16384 는 rimShade, 32768 은 backlight, 65536 은 environmentDiffuse, 131072 는 lightProbeDiffuse, 262144 는 lightmapDiffuse, 524288 은 lightmapDirection, 1048576 은 ambientOcclusionColor (모서리 어둠의 색을 건 프레임, isAmbientOcclusion 이 참일 때만 들어간다), 2097152 는 rimLift (rim 과 같이 켤 때만 들어간다) 이다. (켤 때만 몸 소스에 셈을 더하는 갈래, 확산 줄이 둘 이상이거나 반사 줄이 있는 램프 텍스처, 반사 램프 칸이나 반사 줄이 있는 빛 묶음,
	 *   림 그늘 세기가 0 보다 크거나 역광 색이 있는 빛 묶음, rampRows 는 rampTexture 와, rampRowControl 은 rampRows 와 같이 켤 때만 들어간다)
	 * @param { boolean } [isShadowAlphaTested] - alphaCutoff 를 준 그리기가 그림자를 드리우는지. (기본 false, 참이면 넷째로 알파 시험 그림자 깊이 프로그램을 붙인다)
	 * @returns { Array<object> } { vertexShader, fragmentShader, attributeLocationTable } 의 배열. (몸, 바깥선, 그림자 깊이, isShadowAlphaTested 면 알파 시험 그림자 깊이까지)
	 * @example <caption>로딩 동안 기본과 머티리얼의 프로그램을 뒤에서 링크해 두기</caption>
	 * import { ToonRenderer, ToonMaterial, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const material = new ToonMaterial({ name: "warm", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.baseColor *= vec3(1.1, 1.0, 0.9); }" });
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, ToonRenderer.readProgramSources().concat(ToonRenderer.readProgramSources(material)));
	 * shaderWarmer.update();
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.prepareMaterial(material);
	 * @example <caption>표정(모프 타깃)을 쓰는 캐릭터의 모프 프로그램도 링크해 두기</caption>
	 * import { ToonRenderer, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const sources = ToonRenderer.readProgramSources().concat(ToonRenderer.readProgramSources(null, null, false, undefined, true));
	 * if (sources.length !== 6 || !sources[3].vertexShader.includes("applyMorphTargets")) {
	 * 	throw new Error("morph sources are missing");
	 * }
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, sources);
	 * shaderWarmer.update();
	 * @example <caption>바탕 텍스처를 쓰고 알파 시험 그림자를 드리우는 그리기가 쓸 몸 변형과 그림자 깊이를 링크해 두기</caption>
	 * import { ToonRenderer, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const baseTextureBit = 1;
	 * const shadowBit = 32;
	 * const alphaTestBit = 8192;
	 * const sources = ToonRenderer.readProgramSources(null, null, false, undefined, false, baseTextureBit | shadowBit | alphaTestBit, 255, true);
	 * if (sources.length !== 4 || !sources[0].fragmentShader.includes("#define TOON_NO_EMISSIVE_TEXTURE") || sources[0].fragmentShader.includes("#define TOON_NO_ALPHA_TEST") || !sources[3].fragmentShader.includes("discard")) {
	 * 	throw new Error("variant sources are wrong");
	 * }
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, sources);
	 * shaderWarmer.update();
	 */
	static readProgramSources(material = null, instanceLayout = null, isAmbientOcclusion = false, colorSpace = readEngineColorSpace(), isMorphed = false, featureMask = -1, lightFeatureMask = 0, isShadowAlphaTested = false) {
		// 렌더러와 같은 셈: 모든 갈래를 켠 낱말은 기본 몸이고, 아니면 꺼진 갈래를 지운 몸이다. (툰 셰이더 vanilla/toon 의 패스마다, readSolidVariant, startSolidVariant)
		const isMorphedProgram = isMorphed === true || (featureMask >= 0 && (featureMask & TOON_DRAW_FEATURE_MORPH) !== 0);
		const isLodFadedProgram = featureMask >= 0 && (featureMask & TOON_DRAW_FEATURE_LOD_FADE) !== 0;
		const request = { material: material, instanceLayout: instanceLayout, materialKeywordMask: featureMask, sceneKeywordMask: featureMask >= 0 ? lightFeatureMask : -1, isMorphed: isMorphedProgram, isLodFaded: isLodFadedProgram, isAmbientOcclusion: isAmbientOcclusion, colorSpace: colorSpace };
		const passList = [ShaderPass.forward, ShaderPass.outline, ShaderPass.shadowCaster];
		// 바깥선 패스의 재질 낱말 자리는 바깥선 낱말이라 그리기 낱말을 넘기지 않는다. (기본 바깥선이나 디졸브 바깥선, 다른 바깥선 갈래는 readOutlineProgramSources)
		const outlineFeatureMask = featureMask >= 0 && (featureMask & TOON_DRAW_FEATURE_DISSOLVE) !== 0 ? TOON_OUTLINE_FEATURE_DISSOLVE : -1;
		const sourceList = passList.map((pass) => TOON_SHADER.readProgramSources(System.Object.assign({ pass: pass }, request, pass === ShaderPass.outline ? { materialKeywordMask: outlineFeatureMask, sceneKeywordMask: -1 } : {})));
		if (isShadowAlphaTested === true) {
			sourceList.push(TOON_SHADER.readProgramSources(System.Object.assign({ pass: ShaderPass.shadowCaster, isAlphaTested: true }, request)));
		}
		return sourceList;
	}

	//==============================================================================
	// 바깥선 갈래 프로그램의 소스 반환. (렌더러가 그 바깥선 낱말의 그리기에 짓는 바깥선과 같은 소스, ShaderWarmer 로 미리 링크해 둘 것)
	// - 바깥선 낱말은 그리기 꼴이 정한다: 1 은 outlineWidthTexture, 2 는 outlineColorTexture, 4 는 0 보다 큰 outlineBaseColorBlend, 8 은 디졸브, 16 은 0 이 아닌 outlineVertexDepthScale 과 껍데기 깊이 밀기(outlineDepthData)가 있는 모형, 32 는 앞의 세 텍스처 갈래 가운데 하나라도 켠 그리기의 uvMotion 이다.
	// - 0 이면 기본 바깥선 소스다. (readProgramSources 의 둘째와 같다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } [material] - 머티리얼. (기본 null 이면 빈 조각)
	 * @param { ToonInstanceLayout | null } [instanceLayout] - 인스턴스 꼴. (기본 null 이면 없음)
	 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, 그릴 렌더러의 getColorSpace 와 같은 값)
	 * @param { boolean } [isMorphed] - 모프 타깃을 쓰는 그리기인지. (기본 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 디더로 그리는 그리기인지. (기본 false)
	 * @param { number } [outlineFeatureMask] - 바깥선 낱말. (기본 0)
	 * @returns { Array<object> } { vertexShader, fragmentShader, attributeLocationTable } 하나의 배열.
	 * @example <caption>굵기 텍스처와 바탕색 섞기를 쓰는 그리기의 바깥선을 링크해 두기</caption>
	 * import { ToonRenderer, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const widthTextureBit = 1;
	 * const baseColorBit = 4;
	 * const sources = ToonRenderer.readOutlineProgramSources(null, null, undefined, false, false, widthTextureBit | baseColorBit);
	 * if (sources.length !== 1 || !sources[0].vertexShader.includes("outlineWidthTexture") || !sources[0].fragmentShader.includes("baseColorTexture")) {
	 * 	throw new Error("outline variant sources are wrong");
	 * }
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, sources);
	 * shaderWarmer.update();
	 */
	static readOutlineProgramSources(material = null, instanceLayout = null, colorSpace = readEngineColorSpace(), isMorphed = false, isLodFaded = false, outlineFeatureMask = 0) {
		return [TOON_SHADER.readProgramSources({ pass: ShaderPass.outline, material: material, instanceLayout: instanceLayout, materialKeywordMask: outlineFeatureMask > 0 ? outlineFeatureMask : -1, sceneKeywordMask: 0, isMorphed: isMorphed === true, isLodFaded: isLodFaded === true, colorSpace: colorSpace })];
	}

	//==============================================================================
	// 가짜 그림자 프로그램의 소스 반환. (렌더러가 가짜 그림자 그리기에 짓는 것과 같은 소스, ShaderWarmer 로 미리 링크해 둘 것)
	//==============================================================================
	/**
	 * @static
	 * @param { MaterialBase | null } [material] - 재질. (기본 null 이면 빈 조각, 정점 조각만 쓴다, LitMaterial 과 UnlitMaterial 의 알파 시험은 재질의 텍스처를 읽는다)
	 * @param { ToonInstanceLayout | null } [instanceLayout] - 인스턴스 꼴. (기본 null 이면 없음)
	 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, 그릴 렌더러의 getColorSpace 와 같은 값)
	 * @param { boolean } [isMorphed] - 모프 타깃을 쓰는 그리기인지. (기본 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 디더로 그리는 그리기인지. (기본 false)
	 * @param { boolean } [isAlphaTested] - alphaCutoff 를 준 그리기인지. (기본 false)
	 * @param { boolean } [isDissolved] - 디졸브를 켠 그리기인지. (기본 false)
	 * @returns { Array<object> } { vertexShader, fragmentShader, attributeLocationTable } 하나의 배열.
	 * @example <caption>가짜 그림자 프로그램을 링크해 두기</caption>
	 * import { ToonRenderer, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const sources = ToonRenderer.readFakeShadowProgramSources();
	 * if (sources.length !== 1 || !sources[0].vertexShader.includes("fakeShadowShift") || !sources[0].fragmentShader.includes("fakeShadowColor")) {
	 * 	throw new Error("fake shadow sources are wrong");
	 * }
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, sources);
	 * shaderWarmer.update();
	 */
	static readFakeShadowProgramSources(material = null, instanceLayout = null, colorSpace = readEngineColorSpace(), isMorphed = false, isLodFaded = false, isAlphaTested = false, isDissolved = false) {
		return [readDepthOverlaySources(ShaderPass.fakeShadow, material, instanceLayout, colorSpace, isMorphed, isLodFaded, isAlphaTested, isDissolved)];
	}

	//==============================================================================
	// 화면 공간 앞머리 그림자 프로그램의 소스 반환. (렌더러가 앞머리 그림자를 받는 그리기에 짓는 것과 같은 소스, ShaderWarmer 로 미리 링크해 둘 것)
	//==============================================================================
	/**
	 * @static
	 * @param { MaterialBase | null } [material] - 재질. (기본 null 이면 빈 조각, 정점 조각만 쓴다, LitMaterial 과 UnlitMaterial 의 알파 시험은 재질의 텍스처를 읽는다)
	 * @param { ToonInstanceLayout | null } [instanceLayout] - 인스턴스 꼴. (기본 null 이면 없음)
	 * @param { string } [colorSpace] - 색 공간. (ColorSpace, 기본은 엔진의 색 공간, 그릴 렌더러의 getColorSpace 와 같은 값)
	 * @param { boolean } [isMorphed] - 모프 타깃을 쓰는 그리기인지. (기본 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 디더로 그리는 그리기인지. (기본 false)
	 * @param { boolean } [isAlphaTested] - alphaCutoff 를 준 그리기인지. (기본 false)
	 * @param { boolean } [isDissolved] - 디졸브를 켠 그리기인지. (기본 false)
	 * @returns { Array<object> } { vertexShader, fragmentShader, attributeLocationTable } 하나의 배열.
	 * @example <caption>앞머리 그림자 프로그램을 링크해 두기</caption>
	 * import { ToonRenderer, ShaderWarmer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const sources = ToonRenderer.readHairShadowProgramSources();
	 * if (sources.length !== 1 || !sources[0].fragmentShader.includes("hairDepthTexture")) {
	 * 	throw new Error("hair shadow sources are wrong");
	 * }
	 * const shaderWarmer = new ShaderWarmer(webGL2RenderingContext, sources);
	 * shaderWarmer.update();
	 */
	static readHairShadowProgramSources(material = null, instanceLayout = null, colorSpace = readEngineColorSpace(), isMorphed = false, isLodFaded = false, isAlphaTested = false, isDissolved = false) {
		return [readDepthOverlaySources(ShaderPass.hairShadow, material, instanceLayout, colorSpace, isMorphed, isLodFaded, isAlphaTested, isDissolved)];
	}

	//==============================================================================
	// 몸 프로그램의 샘플러 유닛과 재질 블록 자리 정하기. (몸 프로그램을 지을 때마다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } solidProgram - 몸 프로그램.
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸 프로그램인지.
	 * @private
	 */
	prepareSolidProgram(solidProgram, isAmbientOcclusion) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		solidProgram.useProgram();
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("shadowTexture"), SHADOW_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("baseColorTexture"), BASE_COLOR_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("emissiveTexture"), EMISSIVE_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("decalTexture"), DECAL_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("rampTexture"), RAMP_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("matcapTexture"), MATCAP_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("localShadowTexture"), LOCAL_SHADOW_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("angelRingTexture"), ANGEL_RING_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("normalMapTexture"), NORMAL_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("surfaceMaskTexture"), MASK_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("shadeColorTexture"), SHADE_COLOR_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("faceShadowTexture"), FACE_SHADOW_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("controlTexture"), CONTROL_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("matcapNormalTexture"), MATCAP_NORMAL_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("hatchingTexture"), HATCHING_TEXTURE_UNIT);
		webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("uvMotionMaskTexture"), UV_MOTION_MASK_TEXTURE_UNIT);
		if (isAmbientOcclusion) {
			webGL2RenderingContext.uniform1i(solidProgram.getUniformLocation("ambientOcclusionTexture"), AMBIENT_OCCLUSION_TEXTURE_UNIT);
		}
		const blockIndex = webGL2RenderingContext.getUniformBlockIndex(solidProgram.getProgram(), MATERIAL_BLOCK_NAME);
		if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
			webGL2RenderingContext.uniformBlockBinding(solidProgram.getProgram(), blockIndex, MATERIAL_BLOCK_BINDING);
		}
		const frameBlockIndex = webGL2RenderingContext.getUniformBlockIndex(solidProgram.getProgram(), FRAME_BLOCK_NAME);
		if (frameBlockIndex !== webGL2RenderingContext.INVALID_INDEX) {
			webGL2RenderingContext.uniformBlockBinding(solidProgram.getProgram(), frameBlockIndex, FRAME_BLOCK_BINDING);
		}
		webGL2RenderingContext.useProgram(previousProgram);
	}

	//==============================================================================
	// 세 프로그램의 컴파일 시작. (몸, 바깥선, 깊이 순서, 모서리 어둠 몸이면 몸 하나, isDeferred 면 결과를 확인하지 않고 맡기기만 한다, 아니면 짓고 확인한다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼. (null 이면 빈 조각)
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴. (null 이면 없음)
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸 프로그램만 지을 때 true.
	 * @param { boolean } isDeferred - 컴파일만 맡길 때 true. (ShaderProgram.finishBuild 로 끝낸다)
	 * @param { boolean } [isMorphed] - 모프 타깃을 넣은 프로그램인지. (기본 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 디더를 넣은 프로그램인지. (기본 false)
	 * @returns { Array<ShaderProgram | null> } 지은 프로그램. (짓지 못하면 던진다, 모든 갈래를 켠 몸이 샘플러 한도를 넘으면 몸 자리가 null)
	 * @private
	 */
	startProgramList(material, instanceLayout, isAmbientOcclusion, isDeferred, isMorphed = false, isLodFaded = false) {
		const request = { material: material, instanceLayout: instanceLayout, isAmbientOcclusion: isAmbientOcclusion, isMorphed: isMorphed, isLodFaded: isLodFaded, colorSpace: this.getColorSpace() };
		const programList = [];
		try {
			// 모든 갈래를 켠 몸이 샘플러 한도를 넘으면 짓지 않는다. (기기에 따라 링크가 실패하니 어느 기기에서나 짓지 않고, 그리기마다 켠 갈래만 지은 몸으로 그린다)
			const isSolidOverLimit = readMaterialSamplerCount(material) + TOON_FULL_BUILTIN_SAMPLER_COUNT + (isAmbientOcclusion ? 1 : 0) > TOON_MAXIMUM_SOLID_SAMPLERS;
			programList.push(isSolidOverLimit ? null : this.#programCache.startProgram(TOON_SHADER, System.Object.assign({ pass: ShaderPass.forward }, request), isDeferred));
			if (!isAmbientOcclusion) {
				programList.push(this.#programCache.startProgram(TOON_SHADER, System.Object.assign({ pass: ShaderPass.outline }, request), isDeferred));
				programList.push(this.#programCache.startProgram(TOON_SHADER, System.Object.assign({ pass: ShaderPass.shadowCaster }, request), isDeferred));
			}
		}
		catch (error) {
			for (const shaderProgram of programList) {
				if (shaderProgram !== null) {
					shaderProgram.destroy();
				}
			}
			throw error;
		}
		return programList;
	}

	//==============================================================================
	// 프로그램 칸과 기능 갈래 몸의 열쇠.
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸 프로그램인지.
	 * @param { number } [featureMask] - 기능 갈래 몸이면 그리기 낱말. (-1 이면 프로그램 칸의 열쇠)
	 * @param { number } [lightFeatureMask] - 기능 갈래 몸이면 빛 낱말. (프로그램 칸의 열쇠면 보지 않는다, 기본 0)
	 * @param { boolean } [isMorphed] - 모프 프로그램 칸인지. (기본은 featureMask 의 모프 비트, 프로그램 칸의 열쇠면 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 프로그램 칸인지. (기본은 featureMask 의 LOD 교차 페이드 비트, 프로그램 칸의 열쇠면 false)
	 * @param { boolean } [isPointLightListed] - 물체마다의 점광 번호 목록을 도는 몸인지. (기본 false)
	 * @returns { string } 열쇠. (ShaderProgramCache.readProgramKey 의 열쇠, 머티리얼 번호가 맨 앞, 모프 칸은 /morph, LOD 교차 페이드 칸은 /lodFade 가 붙는다)
	 * @private
	 */
	readProgramKey(material, instanceLayout, isAmbientOcclusion, featureMask = -1, lightFeatureMask = 0, isMorphed = featureMask >= 0 && (featureMask & TOON_DRAW_FEATURE_MORPH) !== 0, isLodFaded = featureMask >= 0 && (featureMask & TOON_DRAW_FEATURE_LOD_FADE) !== 0, isPointLightListed = false) {
		// 툰 셰이더의 프로그램 캐시 열쇠. (기능 갈래 몸은 몸 패스와 두 마스크, 프로그램 칸은 패스 묶음)
		return ShaderProgramCache.readProgramKey({ shader: TOON_SHADER, material: material, instanceLayout: instanceLayout, pass: featureMask >= 0 ? ShaderPass.forward : null, isAmbientOcclusion: isAmbientOcclusion, isMorphed: isMorphed, isLodFaded: isLodFaded, materialKeywordMask: featureMask, sceneKeywordMask: lightFeatureMask, isPointLightListed: isPointLightListed });
	}

	//==============================================================================
	// 세 프로그램 짓기. (짓지 못하면 던진다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼. (null 이면 빈 조각)
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴. (null 이면 없음)
	 * @param { object | null } [baseProgramSet] - 모서리 어둠 몸 프로그램만 짓고 바깥선과 그림자 깊이는 이 칸의 것을 같이 쓸 때. (기본 null)
	 * @param { Array<ShaderProgram> | null } [startedProgramList] - 미리 짓기가 컴파일을 맡겨 둔 프로그램. (있으면 새로 컴파일하지 않고 그 결과를 끝내 쓴다, 기본 null)
	 * @param { boolean } [isMorphed] - 세 정점 셰이더에 모프 타깃을 넣을지. (기본 false)
	 * @param { boolean } [isLodFaded] - 조각 셰이더에 LOD 교차 페이드 디더를 넣을지. (기본 false)
	 * @returns { object } 세 프로그램 칸. ({ solid, outline, depth } 마다 { program, kind, frameSerial, lightSet, lightVersion }, 같이 쓰면 isAmbientOcclusion true 와 baseProgramSet, 모든 갈래를 켠 몸이 샘플러 한도를 넘으면 solid 가 null)
	 * @private
	 */
	createProgramSet(material, instanceLayout, baseProgramSet = null, startedProgramList = null, isMorphed = false, isLodFaded = false) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const programList = startedProgramList !== null ? startedProgramList : this.startProgramList(material, instanceLayout, baseProgramSet !== null, false, isMorphed, isLodFaded);
		try {
			for (const shaderProgram of programList) {
				if (shaderProgram !== null) {
					shaderProgram.finishBuild();
				}
			}
		}
		catch (error) {
			for (const shaderProgram of programList) {
				if (shaderProgram !== null) {
					shaderProgram.destroy();
				}
			}
			throw error;
		}
		const solidProgram = programList[0];
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		if (solidProgram !== null) {
			this.prepareSolidProgram(solidProgram, baseProgramSet !== null);
		}
		const bindBlock = (shaderProgram, blockName, binding) => {
			const blockIndex = webGL2RenderingContext.getUniformBlockIndex(shaderProgram.getProgram(), blockName);
			if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
				webGL2RenderingContext.uniformBlockBinding(shaderProgram.getProgram(), blockIndex, binding);
			}
		};
		for (const shaderProgram of programList) {
			if (shaderProgram !== null) {
				bindBlock(shaderProgram, FRAME_BLOCK_NAME, FRAME_BLOCK_BINDING);
			}
		}
		const createEntry = (shaderProgram, kind) => {
			return { program: shaderProgram, kind: kind, lightSet: null, lightVersion: -1 };
		};
		const solidEntry = solidProgram !== null ? createEntry(solidProgram, ToonProgramKind.solid) : null;
		if (baseProgramSet !== null) {
			webGL2RenderingContext.useProgram(previousProgram);
			return { solid: solidEntry, outline: baseProgramSet.outline, depth: baseProgramSet.depth, isAmbientOcclusion: true, baseProgramSet: baseProgramSet };
		}
		bindBlock(programList[1], OUTLINE_BLOCK_NAME, OUTLINE_BLOCK_BINDING);
		webGL2RenderingContext.useProgram(previousProgram);
		return { solid: solidEntry, outline: createEntry(programList[1], ToonProgramKind.outline), depth: createEntry(programList[2], ToonProgramKind.depth) };
	}

	//==============================================================================
	// 머티리얼과 인스턴스 꼴의 프로그램 반환. (없으면 짓고, 짓지 못한 것은 알리고 null 을 기억해 다시 짓지 않는다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼. (null 이면 빈 조각)
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴. (null 이면 없음)
	 * @param { boolean } [isMorphed] - 모프 타깃을 쓰는 그리기인지. (기본 false)
	 * @param { boolean } [isLodFaded] - LOD 교차 페이드 디더로 그리는 그리기인지. (기본 false)
	 * @returns { object | null } { solid, outline, depth } 프로그램 칸. (짓지 못했으면 null)
	 * @private
	 */
	readProgramSet(material, instanceLayout, isMorphed = false, isLodFaded = false) {
		return this.readProgramSetVariant(material, instanceLayout, this.#ambientOcclusionInput !== null, isMorphed, isLodFaded);
	}

	//==============================================================================
	// 머티리얼과 인스턴스 꼴과 모서리 어둠 변형의 프로그램 반환. (readProgramSet 이 부른다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼. (null 이면 빈 조각)
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴. (null 이면 없음)
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸 프로그램인지.
	 * @param { boolean } [isMorphed] - 세 정점 셰이더에 모프 타깃을 넣은 칸인지. (기본 false)
	 * @param { boolean } [isLodFaded] - 조각 셰이더에 LOD 교차 페이드 디더를 넣은 칸인지. (기본 false)
	 * @returns { object | null } { solid, outline, depth } 프로그램 칸. (짓지 못했으면 null)
	 * @private
	 */
	readProgramSetVariant(material, instanceLayout, isAmbientOcclusion, isMorphed = false, isLodFaded = false) {
		if (material === null && instanceLayout === null && !isAmbientOcclusion && !isMorphed && !isLodFaded) {
			return this.readDefaultProgramSet();
		}
		// 정렬한 그리기 줄은 같은 머티리얼이 이어진다. 마지막에 찾은 것이면 열쇠 글을 짓지 않는다.
		const lastProgramKey = this.#lastProgramKey;
		if (lastProgramKey !== null && lastProgramKey.material === material && lastProgramKey.instanceLayout === instanceLayout && lastProgramKey.isAmbientOcclusion === isAmbientOcclusion && lastProgramKey.isMorphed === isMorphed && lastProgramKey.isLodFaded === isLodFaded) {
			return lastProgramKey.programSet;
		}
		const key = this.readProgramKey(material, instanceLayout, isAmbientOcclusion, -1, 0, isMorphed, isLodFaded);
		if (this.#programSets.has(key)) {
			const programSet = this.#programSets.get(key);
			this.#lastProgramKey = { material: material, instanceLayout: instanceLayout, isAmbientOcclusion: isAmbientOcclusion, isMorphed: isMorphed, isLodFaded: isLodFaded, programSet: programSet };
			return programSet;
		}
		// 미리 짓기가 컴파일을 맡겨 둔 것이 있으면 그것을 끝내 쓴다. (아직 안 끝났으면 여기서 기다린다, 동작은 그 자리에서 짓는 것과 같다)
		const startedProgramList = this.takePendingBuild(key);
		// 모서리 어둠 몸 프로그램은 바깥선과 그림자 깊이를 기본 칸과 같이 쓴다. 짓지 못하면 (머티리얼 텍스처가 조각 셰이더 유닛을 다 쓴 기기 같은) 모서리 어둠 없이 기본 칸으로 그린다.
		let baseProgramSet = null;
		if (isAmbientOcclusion) {
			baseProgramSet = this.readProgramSetVariant(material, instanceLayout, false, isMorphed, isLodFaded);
			if (baseProgramSet === null) {
				this.deletePendingPrograms(startedProgramList);
				// 컨텍스트를 잃은 탓이면 기억하지 않는다. (되살린 뒤 다시 짓는다)
				if (!this.getWebGL2RenderingContext().isContextLost()) {
					this.#programSets.set(key, null);
				}
				return null;
			}
		}
		let programSet = null;
		try {
			programSet = this.createProgramSet(material, instanceLayout, baseProgramSet, startedProgramList, isMorphed, isLodFaded);
		}
		catch (error) {
			const name = material !== null && material.getName() !== "" ? material.getName() : key;
			System.console.error(`ToonRenderer: 머티리얼 ${name} 의 셰이더를 짓지 못했습니다.`, error);
			// 셰이더 탓이면 게임에 한 번 알리고 기억한다. 컨텍스트를 잃은 탓이면 알리지도 기억하지도 않고, 되살린 뒤 다시 짓는다.
			if (!reportShaderBuildFailure(this.getWebGL2RenderingContext(), `ToonRenderer.${name}`, error)) {
				return null;
			}
			if (baseProgramSet !== null) {
				programSet = { solid: baseProgramSet.solid, outline: baseProgramSet.outline, depth: baseProgramSet.depth, isAmbientOcclusion: true, isShared: true, baseProgramSet: baseProgramSet };
			}
		}
		this.#programSets.set(key, programSet);
		return programSet;
	}

	//==============================================================================
	// 머티리얼 짓기. (셰이더 조각, toonmaterial.js 머리말)
	//==============================================================================
	/**
	 * @param { object } chunks - { name, uniformChunk, surfaceChunk, lightChunk, vertexChunk } (없는 칸은 빈 글)
	 * @returns { ToonMaterial } 지은 머티리얼.
	 */
	createMaterial(chunks) {
		return new ToonMaterial(chunks);
	}

	//==============================================================================
	// 툰 셰이더 반환. (ShaderLibrary 의 "vanilla/toon", 재질 키워드는 그리기 낱말, 장면 키워드는 빛 낱말)
	//==============================================================================
	/**
	 * @returns { Shader } 툰 셰이더.
	 * @example <caption>렌더러의 셰이더로 그리기 낱말 이름을 비트로 바꾸기</caption>
	 * import { ToonRenderer, ShaderLibrary } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const shader = renderer.getShader();
	 * if (shader !== ShaderLibrary.find("vanilla/toon") || shader.readMaterialKeywordMask(["alphaTest"]) !== 8192) {
	 * 	throw new Error("unexpected toon shader");
	 * }
	 */
	getShader() {
		return TOON_SHADER;
	}

	//==============================================================================
	// 프로그램 캐시 반환. (맡긴 짓기, 비동기 짓기, 샘플러 한도 알림)
	//==============================================================================
	/**
	 * @returns { ShaderProgramCache } 이 렌더러의 프로그램 캐시.
	 * @example
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setAsyncProgramBuild(false);
	 * if (renderer.getProgramCache().isAsyncBuild()) {
	 * 	throw new Error("async build must follow the renderer");
	 * }
	 */
	getProgramCache() {
		return this.#programCache;
	}

	//==============================================================================
	// 머티리얼의 프로그램을 미리 짓기. (처음 그릴 때의 멈춤을 피할 때, 짓지 못하면 false)
	//==============================================================================
	/**
	 * @param { MaterialBase | null } material - 미리 지을 머티리얼. (null 이면 기본 프로그램, LitMaterial 과 UnlitMaterial 은 지금 장면(기본 빛 묶음, 받는 그림자)이 켜는 변형 하나를 짓는다)
	 * @param { ToonInstanceLayout | null } [instanceLayout] - 함께 쓸 인스턴스 꼴. (기본 null)
	 * @param { boolean } [isMorphed] - 모프 타깃을 넣은 프로그램 칸(몸, 바깥선, 그림자 깊이)을 지을지. (기본 false, 모프 가중치를 쓸 모형은 참으로도 한 번 부른다)
	 * @returns { boolean } 짓지 못하면 false. (머티리얼 텍스처와 모든 갈래의 내장 샘플러를 더해 TOON_MAXIMUM_SOLID_SAMPLERS 를 넘어도 false 이고 무엇이 몇 개인지 콘솔에 경고한다, 이때 바깥선과 그림자 깊이는 짓고 몸은 그리기마다 켠 갈래만 지어 그린다)
	 * @example <caption>불러오는 동안 머티리얼 프로그램을 미리 짓기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const material = renderer.createMaterial({
	 * 	name: "checker",
	 * 	surfaceChunk: "void applySurface(inout ToonSurface surface) { vec3 cell = floor(surface.worldPosition * 4.0); surface.baseColor *= mod(cell.x + cell.y + cell.z, 2.0) < 1.0 ? 0.7 : 1.0; }",
	 * });
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
	 * const isReady = renderer.prepareMaterial(material) && renderer.prepareMaterial(material, instanceLayout);
	 * if (!isReady) {
	 * 	renderer.deleteMaterial(material);
	 * }
	 * @example <caption>표정(모프 타깃)을 쓰는 캐릭터의 모프 프로그램까지 미리 짓기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const isReady = renderer.prepareMaterial(null) && renderer.prepareMaterial(null, null, true);
	 * if (!isReady) {
	 * 	throw new Error("morph program is not ready");
	 * }
	 */
	prepareMaterial(material, instanceLayout = null, isMorphed = false) {
		if (material !== null && material.getShader() !== null) {
			// 셰이더를 든 재질은 지금 장면(기본 빛 묶음, 받는 그림자)이 켜는 변형 하나를 짓는다.
			const shader = material.getShader();
			const materialKeywordMask = this.readMeshDrawKeywordMask(shader, material, material.readMeshAlphaCutoff() > 0, false, material.getBlendMode() === null && material.isMeshAlphaIgnored(), false);
			const { sceneKeywordMask, indirectMode } = this.readMeshPlannedScene(shader, material, materialKeywordMask, this.#lightSet.getLightEnvironment(), true, material.readMeshShadowExtinction() > 0);
			const isAmbientOcclusion = this.readMeshAmbientOcclusion(shader, material, materialKeywordMask, sceneKeywordMask, this.#ambientOcclusionInput !== null);
			return isAmbientOcclusion !== null && this.readMeshProgramEntry(this.createMeshProgramRequest(shader, material, instanceLayout, ShaderPass.forward, isMorphed === true, false, false, isAmbientOcclusion, materialKeywordMask, sceneKeywordMask, indirectMode, this.#lightSet.getLightEnvironment().isPointLightListed()), material) !== null;
		}
		const programSet = this.readProgramSet(material, instanceLayout, isMorphed === true);
		if (programSet === null) {
			return false;
		}
		if (readMaterialSamplerCount(material) + TOON_FULL_BUILTIN_SAMPLER_COUNT > TOON_MAXIMUM_SOLID_SAMPLERS) {
			this.warnFullBodySamplerLimit(material);
			return false;
		}
		return true;
	}

	//==============================================================================
	// 모든 갈래를 켠 몸이 샘플러 한도를 넘어 미리 짓지 않은 것 경고하기. (머티리얼마다 한 번)
	// - 그리기는 켠 갈래만 지은 몸으로 되므로 오류가 아니다. (그리기 하나가 켠 갈래로도 넘으면 reportSamplerLimit 이 오류로 알린다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @private
	 */
	warnFullBodySamplerLimit(material) {
		const key = `${material !== null ? material.getId() : 0}/full`;
		if (this.#programCache.isSamplerLimitReported(key)) {
			return;
		}
		const materialSamplerCount = readMaterialSamplerCount(material);
		const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
		System.console.warn(`ToonRenderer: 머티리얼 ${name} 은 모든 기능을 켠 몸 셰이더의 샘플러가 ${materialSamplerCount + TOON_FULL_BUILTIN_SAMPLER_COUNT} 개로 한도 ${TOON_MAXIMUM_SOLID_SAMPLERS} 개를 넘어 그 몸을 미리 짓지 않습니다. 그리기마다 켠 기능만 넣은 몸을 처음 그릴 때 지어 그립니다. (머티리얼 텍스처 ${materialSamplerCount} 개, 내장 ${TOON_FULL_BUILTIN_SAMPLER_COUNT} 개)`);
		this.#programCache.addSamplerLimitReport(key);
	}

	//==============================================================================
	// 몸 조각 셰이더 샘플러 한도를 넘은 것 알리기. (머티리얼, 두 낱말, 모서리 어둠을 뺐는지마다 한 번, 엔진 오류 길 shaderBuildFailed)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @param { boolean } isAmbientOcclusionDropped - 모서리 어둠을 더하면 넘어 모서리 어둠 없이 그릴 때 true. (아니면 그리기를 건너뜀)
	 * @private
	 */
	reportSamplerLimit(material, featureMask, lightFeatureMask, isAmbientOcclusionDropped) {
		const key = `${material !== null ? material.getId() : 0}/${featureMask & TOON_DRAW_FEATURE_ALL}/${lightFeatureMask}/${isAmbientOcclusionDropped ? 1 : 0}`;
		if (this.#programCache.isSamplerLimitReported(key)) {
			return;
		}
		const materialSamplerCount = readMaterialSamplerCount(material);
		const builtinNames = readBuiltinSamplerNames(featureMask, lightFeatureMask);
		if (isAmbientOcclusionDropped) {
			builtinNames.push(TOON_AMBIENT_OCCLUSION_SAMPLER_NAME);
		}
		const totalCount = materialSamplerCount + builtinNames.length;
		const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
		const result = isAmbientOcclusionDropped ? "모서리 어둠 없이 그립니다" : "그리기를 건너뜁니다";
		const error = new System.Error(`ToonRenderer: 머티리얼 ${name} 의 몸 조각 셰이더 샘플러 ${totalCount} 개가 한도 ${TOON_MAXIMUM_SOLID_SAMPLERS} 개를 넘어 ${result}. (머티리얼 텍스처 ${materialSamplerCount} 개, 내장 ${builtinNames.length} 개: ${builtinNames.join(", ")})`);
		System.console.error(error.message);
		// 컨텍스트를 잃은 탓이면 기억하지 않는다. (되살린 뒤 다시 알린다)
		if (reportShaderBuildFailure(this.getWebGL2RenderingContext(), `ToonRenderer.${name}`, error)) {
			this.#programCache.addSamplerLimitReport(key);
		}
	}

	//==============================================================================
	// 몸 변형을 그릴 프로그램 칸 고르기. (샘플러 한도로, 넘으면 null)
	// - 머티리얼 텍스처와 그 그리기가 켠 내장 샘플러를 더해 TOON_MAXIMUM_SOLID_SAMPLERS 를 넘으면 null 이다. (그리기를 건너뛴다)
	// - 모서리 어둠 칸인데 모서리 어둠 샘플러를 더하면 넘으면 기본 칸(모서리 어둠 없음)을 준다. (모서리 어둠 몸을 짓지 못한 머티리얼과 같은 꼴)
	//==============================================================================
	/**
	 * @param { object } programSet - readProgramSet 의 칸.
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @param { boolean } isReported - 넘으면 알릴지.
	 * @returns { object | null } 몸 변형을 고를 칸.
	 * @private
	 */
	readBodyProgramSet(programSet, material, featureMask, lightFeatureMask, isReported) {
		const samplerCount = readMaterialSamplerCount(material) + readBuiltinSamplerCount(featureMask, lightFeatureMask);
		if (samplerCount > TOON_MAXIMUM_SOLID_SAMPLERS) {
			if (isReported) {
				this.reportSamplerLimit(material, featureMask, lightFeatureMask, false);
			}
			return null;
		}
		if (programSet.isAmbientOcclusion === true && programSet.baseProgramSet !== undefined && samplerCount + 1 > TOON_MAXIMUM_SOLID_SAMPLERS) {
			if (isReported) {
				this.reportSamplerLimit(material, featureMask, lightFeatureMask, true);
				this.getFrameStatistics().ambientOcclusionSkippedDrawCount += 1;
			}
			return programSet.baseProgramSet;
		}
		return programSet;
	}

	//==============================================================================
	// 처음 보는 몸 변형을 맡기고 기본 몸으로 그릴지. (기본 true, KHR_parallel_shader_compile 이 없으면 이 값과 상관없이 그 자리에서 짓는다)
	// - 찍기 모드(주소 쿼리 capture)는 이 값과 상관없이 그 자리에서 짓는다. (실행마다 같은 화면)
	// - 품질 덜기(setFeatureQualityMask)를 건 동안 기본 몸으로 그리는 그리기는 덜어 낸 갈래의 값을 꺼 올린다. (짓는 동안의 화면이 덜어 낸 변형의 화면과 같다)
	//==============================================================================
	/**
	 * @param { boolean } isAsync - true 면 장면 중간에 처음 보는 몸 변형을 그 자리에서 짓지 않고, 다 지어질 때까지 전부 켠 기본 몸(같은 화면, 품질 덜기가 지운 갈래는 끈 값으로)으로 그린다. false 면 그 자리에서 짓고 기다린다.
	 * @example
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setAsyncProgramBuild(false);
	 * if (renderer.isAsyncProgramBuild() !== false) {
	 * 	throw new Error("async program build must be off");
	 * }
	 */
	setAsyncProgramBuild(isAsync) {
		this.#programCache.setAsyncBuild(isAsync);
	}

	//==============================================================================
	// 처음 보는 몸 변형을 맡기고 기본 몸으로 그리는지 읽기.
	//==============================================================================
	/**
	 * @returns { boolean } 처음 보는 몸 변형을 맡기고 기본 몸으로 그리면 true.
	 * @example
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * if (typeof renderer.isAsyncProgramBuild() !== "boolean") {
	 * 	throw new Error("not boolean");
	 * }
	 */
	isAsyncProgramBuild() {
		return this.#programCache.isAsyncBuild();
	}

	//==============================================================================
	// 그리기 줄에 담긴 것이 쓸 프로그램 변형을 그리지 않고 미리 짓기. (유니티 ShaderVariantCollection.WarmUp, 언리얼 PSO 캐시 꼴)
	// - 머티리얼, 인스턴스 꼴, 몸 기능 비트(빛 묶음과 그리기 꼴이 정함), 모서리 어둠 몸, 바깥선, 그림자 깊이를 그리기 줄이 그릴 때와 같은 열쇠로 짓는다. (alphaCutoff 를 준 그림자 드리우개가 있으면 알파 시험 그림자 깊이도)
	// - 몸은 점광 고리를 켠 것과 끈 것을 함께 짓는다. (점광이 처음 나타나거나 모두 사라지는 첫 그리기가 끊기지 않게, 켠 쪽은 점광 세 갈래를 모두 켠 넓은 변형이고 렌더러가 좁은 변형 대신 그것으로 그린다)
	// - 모프 타깃이 있는 모형은 지금 가중치와 상관없이 모프를 넣은 것과 뺀 것을 둘 다 짓는다. (몸, 깊이 먼저 그리기, 바깥선 껍데기, 그림자 깊이, 선의 판에 그려지면 화면 공간 바깥선의 모프 선의 판까지)
	// - 바깥선 껍데기는 담은 것이 켠 바깥선 갈래(굵기 텍스처, 색 텍스처, 바탕색 섞기, 디졸브, 꼭짓점 깊이 밀기)를 넣은 것을 짓는다. 장면 중간에 켤 갈래는 그 꼴을 준 그리기 줄을 queueList 로 준다.
	// - dissolveMode 를 준 것은 지금 진행과 상관없이 디졸브를 넣은 것과 뺀 것을 둘 다 짓는다. (몸, 바깥선 껍데기, 그림자 깊이, 선의 판)
	// - 첫 그리기에서 처음 보는 조합의 프로그램을 짓느라 한 프레임이 끊기는 것을 불러오는 동안으로 옮긴다. 장면을 담은 뒤 첫 프레임 앞에서 한 번 부른다.
	// - KHR_parallel_shader_compile 이 있으면 컴파일만 맡기고 프레임마다 끝났는지 물어 주 스레드를 막지 않는다. 없으면 이 호출 안에서 짓는다.
	// - 미리 짓기가 끝나기 전에 그려도 된다. 아직 안 지어진 변형은 그 자리에서 지어 쓴다. (동작은 같다)
	//==============================================================================
	/**
	 * @param { ToonDrawQueue } queue - 변형을 읽을 그리기 줄. (담은 것만 읽고 그리지 않는다)
	 * @param { object } [options] - 게임이 장면 중간에 쓸 조합 목록. (유니티 ShaderVariantCollection 처럼, 기본은 빈 객체)
	 * @param { Array<ToonDrawQueue> } [options.queueList] - 더 읽을 그리기 줄. (나중에 나올 재질이나 인스턴스 꼴을 담은 줄)
	 * @param { Array<ToonLightSet> } [options.lightSetList] - 그리기 줄의 모든 그리기에 더 맞춰 볼 빛 묶음. (지금 값의 기능 비트를 쓴다)
	 * @param { Array<string> } [options.shadowFilterList] - 해 그림자를 받는 그리기에 더 맞춰 볼 거르기. (ShadowFilter 의 값, 품질 단계를 바꿀 때 쓸 거르기의 변형을 미리 짓는다, 지금 거르기는 주지 않아도 짓는다)
	 * @param { boolean } [options.dissolve] - 디졸브로 그릴 변형도 짓는다. (기본 false, 장면 중간에 dissolveMode 를 줄 그리기가 있을 때, 담은 것마다 디졸브를 넣은 몸, 바깥선, 그림자 깊이와 선의 판을 더 짓는다, dissolveMode 를 이미 준 그리기는 진행이 0 이어도 주지 않아도 짓는다)
	 * @param { boolean } [options.characterShadow] - 캐릭터 칸이 있는 그림자 판을 받는 변형도 짓는다. (기본 false, 장면 중간에 그 칸을 켜거나 품질 단계를 바꿔 칸이 생길 때, 칸이 있는 판을 이미 건 뒤의 미리 짓기와 receivesCharacterShadow 를 준 그리기는 주지 않아도 짓는다, 툰 그리기만)
	 * @param { boolean } [options.lodFade] - LOD 교차 페이드 디더로 그릴 변형도 짓는다. (기본 false, LodGroup 의 교차 페이드로 장면 중간에 lodFade 를 줄 그리기가 있을 때, 담은 것마다 디더 칸의 몸, 바깥선, 그림자 깊이를 더 짓는다)
	 * @param { Array<Array<string>> } [options.lightFeatureList] - 더 맞춰 볼 빛 묶음 쪽 기능 조합. (조합마다 "rampTexture", "shadeStops", "rim", "shadeRim", "intensityLimit", "pointSpot", "pointDecay", "pointRange", "pointLights", "specular", "rampRows", "specularRamp", "rimShade", "backlight", "environmentDiffuse", "lightProbeDiffuse", "lightmapDiffuse", "lightmapDirection", "ambientOcclusionColor" 중 그 빛 묶음에 더 켜질 것의 이름, 이미 켜진 것에 더해 맞춰 본다. pointSpot, pointDecay, pointRange 는 점광 가운데 스포트라이트, 거리 감쇠, 반지름을 쓰는 빛이 생길 때, specular 는 하이라이트 세기를 0 보다 크게 할 때. 점광이 나타나거나 사라질 때의 짝(pointLights)은 주지 않아도 늘 짓는다)
	 * @returns { ToonProgramPrewarm } 미리 짓기의 진행. (isReady, wait)
	 * @example <caption>장면을 담은 뒤 첫 프레임 앞에 변형을 미리 짓기</caption>
	 * import { ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#f0e8e0");
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const queue = new ToonDrawQueue();
	 * queue.addMesh(mesh, Matrix4.createIdentity(), { castsShadow: false });
	 * const prewarm = renderer.prewarmDrawQueue(queue);
	 * prewarm.wait().then(() => {
	 * 	if (!prewarm.isReady()) {
	 * 		throw new Error("prewarm is not ready");
	 * 	}
	 * });
	 * @example <caption>장면 중간에 켜질 림 라이트 조합까지 미리 짓기</caption>
	 * import { ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#f0e8e0");
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const queue = new ToonDrawQueue();
	 * queue.addMesh(mesh, Matrix4.createIdentity(), { castsShadow: false });
	 * const prewarm = renderer.prewarmDrawQueue(queue, { lightFeatureList: [["rim"], ["rim", "shadeRim"]] });
	 * prewarm.wait().then(() => {
	 * 	if (!prewarm.isReady()) {
	 * 		throw new Error("prewarm is not ready");
	 * 	}
	 * });
	 */
	prewarmDrawQueue(queue, options = {}) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.refreshShadowInputs(); // 건 뒤에 캐릭터 칸을 켠 판도 그 칸을 받는 변형으로 짓는다.
		const programRequests = this.expandPrewarmRequests(queue, options);
		const isAmbientOcclusion = programRequests.isAmbientOcclusion || this.#ambientOcclusionInput !== null;
		const isAmbientOcclusionColored = programRequests.isAmbientOcclusionColored || this.isAmbientOcclusionColored();
		const meshRequestList = programRequests.meshItemList.flatMap(({ item, isDissolved }) => this.readMeshPrewarmRequests(item, isDissolved, isAmbientOcclusion, isAmbientOcclusionColored));
		const unitList = this.startMeshPrewarm(meshRequestList, this.#programCache.isParallelCompileSupported());
		if (!this.#programCache.isParallelCompileSupported()) {
			for (const request of programRequests.fakeShadowRequestList) {
				this.readFakeShadowEntry(request.material, request.instanceLayout, request.isMorphed, request.isLodFaded, request.shadowVariant, request.pass, request.hasVertexColor);
			}
			for (const request of programRequests.requests) {
				const isMorphed = isMorphedProgramRequest(request);
				const isLodFaded = isLodFadedProgramRequest(request);
				const programSet = this.readProgramSetVariant(request.material, request.instanceLayout, isAmbientOcclusion, isMorphed, isLodFaded);
				const bodyProgramSet = programSet !== null && request.featureMask >= 0 ? this.readBodyProgramSet(programSet, request.material, request.featureMask, request.lightFeatureMask, false) : null;
				if (bodyProgramSet !== null) {
					this.readSolidVariant(bodyProgramSet, request.material, request.instanceLayout, request.featureMask, request.lightFeatureMask, isListedProgramRequest(request));
				}
				const depthVariant = readRequestDepthVariant(request);
				const outlineFeatureMask = readRequestOutlineFeatureMask(request);
				if (depthVariant !== 0 || outlineFeatureMask !== 0) {
					const baseProgramSet = this.readProgramSetVariant(request.material, request.instanceLayout, false, isMorphed, isLodFaded);
					if (baseProgramSet !== null && depthVariant !== 0) {
						this.readDepthVariantEntry(baseProgramSet, request.material, request.instanceLayout, isMorphed, isLodFaded, depthVariant);
					}
					if (baseProgramSet !== null && outlineFeatureMask !== 0) {
						this.readOutlineVariantEntry(baseProgramSet, request.material, request.instanceLayout, isMorphed, isLodFaded, outlineFeatureMask);
					}
				}
			}
			for (const lineProgram of programRequests.lineProgramList) {
				lineProgram.lineSource.prepareLineProgram(lineProgram.variantIndex);
			}
			return new ToonProgramPrewarm(this, unitList);
		}
		const startSet = (material, instanceLayout, isAmbientOcclusionSet, isMorphedSet, isLodFadedSet) => {
			if (material === null && instanceLayout === null && !isAmbientOcclusionSet && !isMorphedSet && !isLodFadedSet) {
				return;
			}
			const key = this.readProgramKey(material, instanceLayout, isAmbientOcclusionSet, -1, 0, isMorphedSet, isLodFadedSet);
			if (this.#programSets.has(key) || this.#programCache.hasPendingBuild(key)) {
				return;
			}
			try {
				this.#programCache.setPendingBuild(key, this.startProgramList(material, instanceLayout, isAmbientOcclusionSet, true, isMorphedSet, isLodFadedSet));
				unitList.push({ isVariant: false, material: material, instanceLayout: instanceLayout, isAmbientOcclusion: isAmbientOcclusionSet, isMorphed: isMorphedSet, isLodFaded: isLodFadedSet, featureMask: -1, lightFeatureMask: 0 });
			}
			catch (error) {
				// 컨텍스트를 잃은 탓 같은 것은 그릴 때 다시 짓고 알린다.
			}
		};
		for (const request of programRequests.requests) {
			const isMorphed = isMorphedProgramRequest(request);
			const isLodFaded = isLodFadedProgramRequest(request);
			startSet(request.material, request.instanceLayout, false, isMorphed, isLodFaded);
			if (isAmbientOcclusion) {
				startSet(request.material, request.instanceLayout, true, isMorphed, isLodFaded);
			}
		}
		// 화면 공간 바깥선(또는 모서리 어둠의 미리 그리기)의 모프, 디졸브, 양면, 알파 시험 선의 판. (선의 판 주인과 꼴마다 하나)
		for (const lineProgram of programRequests.lineProgramList) {
			try {
				if (lineProgram.lineSource.startLineProgramBuild(lineProgram.variantIndex)) {
					unitList.push({ lineProgram: lineProgram });
				}
			}
			catch (error) {
				// 위와 같다.
			}
		}
		for (const request of programRequests.requests) {
			const featureMask = request.featureMask;
			const lightFeatureMask = request.lightFeatureMask;
			const isListed = isListedProgramRequest(request);
			if (featureMask < 0 || (isFullFeatureMask(featureMask, lightFeatureMask) && !isListed)) {
				continue;
			}
			const isMorphed = (featureMask & TOON_DRAW_FEATURE_MORPH) !== 0;
			const isLodFaded = (featureMask & TOON_DRAW_FEATURE_LOD_FADE) !== 0;
			// 샘플러 한도를 넘는 변형은 짓지 않고, 모서리 어둠을 더해야 넘는 것은 모서리 어둠 없는 변형을 짓는다. (readBodyProgramSet 과 같은 셈)
			const samplerCount = readMaterialSamplerCount(request.material) + readBuiltinSamplerCount(featureMask, lightFeatureMask);
			if (samplerCount > TOON_MAXIMUM_SOLID_SAMPLERS) {
				continue;
			}
			const isAmbientOcclusionVariant = isAmbientOcclusion && samplerCount + 1 <= TOON_MAXIMUM_SOLID_SAMPLERS;
			const setKey = this.readProgramKey(request.material, request.instanceLayout, isAmbientOcclusionVariant, -1, 0, isMorphed, isLodFaded);
			const builtSet = this.#programSets.get(setKey);
			if (builtSet === null || (builtSet !== undefined && (builtSet.isShared === true || (builtSet.variants !== undefined && builtSet.variants.has(isListed ? readListedVariantKey(featureMask, lightFeatureMask) : featureMask * TOON_LIGHT_FEATURE_KEY_SCALE + lightFeatureMask))))) {
				continue;
			}
			const key = this.readProgramKey(request.material, request.instanceLayout, isAmbientOcclusionVariant, featureMask, lightFeatureMask, undefined, undefined, isListed);
			const variantUnit = { isVariant: true, material: request.material, instanceLayout: request.instanceLayout, isAmbientOcclusion: isAmbientOcclusionVariant, isMorphed: isMorphed, isLodFaded: isLodFaded, featureMask: featureMask, lightFeatureMask: lightFeatureMask, isPointLightListed: isListed };
			if (this.#programCache.hasPendingBuild(key)) {
				// 앞선 미리 짓기가 맡겨 두고 끝내지 않은 것은 이 미리 짓기가 끝낸다. (점광 고리 짝처럼 그리기가 바로 쓰지 않는 변형이 맡긴 채 남지 않게)
				unitList.push(variantUnit);
				continue;
			}
			try {
				this.#programCache.setPendingBuild(key, this.startSolidVariant(request.material, request.instanceLayout, isAmbientOcclusionVariant, featureMask, lightFeatureMask, true, isListed));
				unitList.push(variantUnit);
			}
			catch (error) {
				// 위와 같다.
			}
		}
		// 알파 시험이나 디졸브 그림자 깊이와 바깥선 갈래. (그 꼴의 그리기가 있는 머티리얼과 인스턴스 꼴마다 하나, 기본 칸의 것)
		for (const request of programRequests.requests) {
			const depthVariant = readRequestDepthVariant(request);
			const outlineFeatureMask = readRequestOutlineFeatureMask(request);
			if (depthVariant === 0 && outlineFeatureMask === 0) {
				continue;
			}
			const isMorphed = isMorphedProgramRequest(request);
			const isLodFaded = isLodFadedProgramRequest(request);
			const builtSet = this.#programSets.get(this.readProgramKey(request.material, request.instanceLayout, false, -1, 0, isMorphed, isLodFaded));
			if (builtSet === null) {
				continue;
			}
			const unit = { material: request.material, instanceLayout: request.instanceLayout, isMorphed: isMorphed, isLodFaded: isLodFaded, depthVariant: depthVariant, outlineFeatureMask: outlineFeatureMask };
			const depthKey = this.readDepthVariantKey(request.material, request.instanceLayout, isMorphed, isLodFaded, depthVariant);
			const isDepthBuilt = builtSet !== undefined && builtSet.depthVariants !== undefined && builtSet.depthVariants.has(depthVariant);
			const outlineKey = this.readOutlineVariantKey(request.material, request.instanceLayout, isMorphed, isLodFaded, outlineFeatureMask);
			const isOutlineBuilt = builtSet !== undefined && builtSet.outlineVariants !== undefined && builtSet.outlineVariants.has(outlineFeatureMask);
			try {
				if (depthVariant !== 0 && !isDepthBuilt && !this.#programCache.hasPendingBuild(depthKey)) {
					this.#programCache.setPendingBuild(depthKey, this.startDepthVariant(request.material, request.instanceLayout, isMorphed, isLodFaded, depthVariant, true));
					unitList.push(System.Object.assign({ isDepthVariant: true }, unit));
				}
				if (outlineFeatureMask !== 0 && !isOutlineBuilt && !this.#programCache.hasPendingBuild(outlineKey)) {
					this.#programCache.setPendingBuild(outlineKey, this.startOutlineVariant(request.material, request.instanceLayout, isMorphed, isLodFaded, outlineFeatureMask, true));
					unitList.push(System.Object.assign({ isOutlineVariant: true }, unit));
				}
			}
			catch (error) {
				// 위와 같다.
			}
		}
		// 가짜 그림자와 앞머리 그림자. (정점 조각, 인스턴스 꼴, 모프, 디더, 갈래마다 하나)
		for (const request of programRequests.fakeShadowRequestList) {
			const programRequest = this.createFakeShadowRequest(request.material, request.instanceLayout, request.isMorphed, request.isLodFaded, request.shadowVariant, request.pass, request.hasVertexColor);
			const key = ShaderProgramCache.readProgramKey(programRequest);
			if (this.#fakeShadowPrograms.has(key) || this.#programCache.hasPendingBuild(key)) {
				continue;
			}
			try {
				this.#programCache.setPendingBuild(key, this.#programCache.startProgram(programRequest.shader, programRequest, true));
				unitList.push({ fakeShadowRequest: request, key: key });
			}
			catch (error) {
				// 위와 같다.
			}
		}
		if (unitList.length > 0) {
			// 맡긴 컴파일과 링크 명령을 GPU 프로세스로 보낸다. (그리지 않는 프레임에는 명령이 저절로 흘러가지 않아 병렬 짓기가 시작되지 않을 수 있다)
			this.#programCache.flush();
		}
		return new ToonProgramPrewarm(this, unitList);
	}

	//==============================================================================
	// 미리 지을 변형 목록 만들기. (그리기 줄들이 읽은 것에 게임이 준 빛 묶음 쪽 기능 조합을 곱한다)
	//==============================================================================
	/**
	 * @param { ToonDrawQueue } queue - 변형을 읽을 그리기 줄.
	 * @param { object } options - prewarmDrawQueue 의 options.
	 * @returns { object } { isAmbientOcclusion, isAmbientOcclusionColored, requests, meshItemList, lineProgramList, fakeShadowRequestList } (fakeShadowRequestList 는 가짜 그림자와 앞머리 그림자 프로그램 요청, requests 는 ToonDrawQueue.readProgramRequests 와 같은 꼴, lineProgramList 는 지을 선의 판 { lineSource (ToonScreenOutline), variantIndex (모프, 디졸브, 양면, 알파 시험 비트의 합) } 의 배열)
	 * @private
	 */
	expandPrewarmRequests(queue, options) {
		const isDissolvePaired = options.dissolve === true;
		const programRequests = queue.readProgramRequests(this, isDissolvePaired);
		let isAmbientOcclusion = programRequests.isAmbientOcclusion;
		let isAmbientOcclusionColored = programRequests.isAmbientOcclusionColored;
		const requests = programRequests.requests;
		const meshItemList = programRequests.meshItemList;
		const lineProgramList = programRequests.lineProgramList;
		const fakeShadowRequestList = programRequests.fakeShadowRequestList;
		const keySet = new System.Set();
		const requestKey = (request) => `${request.material !== null ? request.material.getId() : 0}/${request.instanceLayout !== null ? request.instanceLayout.getId() : 0}/${request.featureMask}/${request.lightFeatureMask}/${isMorphedProgramRequest(request) ? 1 : 0}/${readRequestDepthVariant(request)}/${readRequestOutlineFeatureMask(request)}/${isLodFadedProgramRequest(request) ? 1 : 0}/${isListedProgramRequest(request) ? 1 : 0}`;
		for (const request of requests) {
			keySet.add(requestKey(request));
		}
		if (options.queueList !== undefined) {
			for (const otherQueue of options.queueList) {
				const otherRequests = otherQueue.readProgramRequests(this, isDissolvePaired);
				isAmbientOcclusion = isAmbientOcclusion || otherRequests.isAmbientOcclusion;
				isAmbientOcclusionColored = isAmbientOcclusionColored || otherRequests.isAmbientOcclusionColored;
				for (const lineProgram of otherRequests.lineProgramList) {
					if (!lineProgramList.some((other) => other.lineSource === lineProgram.lineSource && other.variantIndex === lineProgram.variantIndex)) {
						lineProgramList.push(lineProgram);
					}
				}
				meshItemList.push(...otherRequests.meshItemList);
				fakeShadowRequestList.push(...otherRequests.fakeShadowRequestList);
				for (const request of otherRequests.requests) {
					const key = requestKey(request);
					if (!keySet.has(key)) {
						keySet.add(key);
						requests.push(request);
					}
				}
			}
		}
		const lightMaskList = []; // 빛 낱말을 이 값으로 바꿔 맞춰 볼 것. (lightSetList)
		const addedMaskList = []; // 요청이 이미 가진 빛 낱말에 더해 맞춰 볼 것. (lightFeatureList)
		if (options.lightSetList !== undefined) {
			for (const lightSet of options.lightSetList) {
				const lightFeatureMask = this.readLightFeatureMask(lightSet) & ~(TOON_LIGHT_FEATURE_SHADOW_BITS | TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR);
				lightMaskList.push({ lightFeatureMask: lightFeatureMask, isPointLightListed: this.isPointLightListedDraw(lightSet, lightFeatureMask) });
			}
		}
		if (options.lightFeatureList !== undefined) {
			for (const nameList of options.lightFeatureList) {
				let lightMask = 0;
				for (const name of nameList) {
					const bit = TOON_LIGHT_FEATURE_BIT_TABLE[name];
					if (bit === undefined) {
						throw new System.Error(`ToonRenderer.prewarmDrawQueue: 알 수 없는 빛 기능 이름 ${name} (rampTexture, shadeStops, rim, shadeRim, intensityLimit, pointSpot, pointDecay, pointRange, pointLights, specular, softShadow, shadowCompare, rampRows, specularRamp, rimShade, backlight, environmentDiffuse, lightProbeDiffuse, lightmapDiffuse, lightmapDirection, ambientOcclusionColor)`);
					}
					lightMask |= bit;
				}
				addedMaskList.push(lightMask);
			}
		}
		const baseCount = requests.length;
		for (let index = 0; index < baseCount; ++index) {
			const request = requests[index];
			if (request.featureMask < 0) {
				continue;
			}
			const lightVariantList = []; // { lightFeatureMask, isPointLightListed }.
			const addLightVariant = (lightFeatureMask, isPointLightListed) => {
				lightVariantList.push({ lightFeatureMask: lightFeatureMask, isPointLightListed: isPointLightListed });
			};
			for (const lightVariant of lightMaskList) {
				addLightVariant(lightVariant.lightFeatureMask | (request.lightFeatureMask & (TOON_LIGHT_FEATURE_SHADOW_BITS | TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR)), lightVariant.isPointLightListed); // 그림자 거르기와 모서리 어둠의 색은 빛 묶음이 정하지 않는다.
			}
			for (const addedMask of addedMaskList) {
				addLightVariant(request.lightFeatureMask | addedMask, isListedProgramRequest(request));
			}
			if (options.shadowFilterList !== undefined && (request.featureMask & TOON_DRAW_FEATURE_SHADOW) !== 0) {
				const baseVariantList = [{ lightFeatureMask: request.lightFeatureMask, isPointLightListed: isListedProgramRequest(request) }, ...lightVariantList];
				for (const shadowFilter of options.shadowFilterList) {
					for (const baseVariant of baseVariantList) {
						addLightVariant(applyShadowFilterFeatureBits(baseVariant.lightFeatureMask, shadowFilter), baseVariant.isPointLightListed);
					}
				}
			}
			for (const { lightFeatureMask, isPointLightListed } of lightVariantList) {
				const expanded = { material: request.material, instanceLayout: request.instanceLayout, featureMask: request.featureMask, lightFeatureMask: lightFeatureMask & ~this.#qualityLightFeatureMask, isPointLightListed: isPointLightListed, isBodyDrawn: request.isBodyDrawn, isMorphed: isMorphedProgramRequest(request), isLodFaded: isLodFadedProgramRequest(request), isShadowAlphaTested: request.isShadowAlphaTested === true, isShadowDissolved: request.isShadowDissolved === true, outlineFeatureMask: readRequestOutlineFeatureMask(request) };
				const key = requestKey(expanded);
				if (!keySet.has(key)) {
					keySet.add(key);
					requests.push(expanded);
				}
			}
		}
		// 캐릭터 그림자 칸을 받는 짝. (options.characterShadow, 해 그림자를 받는 몸마다 그 갈래를 넣은 변형)
		if (options.characterShadow === true) {
			const pairCount = requests.length;
			for (let index = 0; index < pairCount; ++index) {
				const request = requests[index];
				if (request.featureMask < 0 || (request.featureMask & TOON_DRAW_FEATURE_SHADOW) === 0 || (request.featureMask & TOON_DRAW_FEATURE_CHARACTER_SHADOW) !== 0) {
					continue;
				}
				const paired = System.Object.assign({}, request, { featureMask: request.featureMask | TOON_DRAW_FEATURE_CHARACTER_SHADOW });
				const key = requestKey(paired);
				if (!keySet.has(key)) {
					keySet.add(key);
					requests.push(paired);
				}
			}
		}
		// 점광 고리 비트를 뒤집은 짝. (점광이 처음 나타나거나 모두 사라지는 프레임의 첫 그리기에서 몸을 짓느라 끊기지 않게, 유니티 ShaderVariantCollection 에 추가 빛 키워드를 켠 것과 끈 것을 같이 넣는 꼴)
		const expandedCount = requests.length;
		for (let index = 0; index < expandedCount; ++index) {
			const request = requests[index];
			if (request.featureMask < 0) {
				continue;
			}
			const twin = { material: request.material, instanceLayout: request.instanceLayout, featureMask: request.featureMask, lightFeatureMask: readPointLightsTwinMask(request.lightFeatureMask) & ~this.#qualityLightFeatureMask, isBodyDrawn: request.isBodyDrawn, isMorphed: isMorphedProgramRequest(request), isLodFaded: isLodFadedProgramRequest(request), isShadowAlphaTested: request.isShadowAlphaTested === true, isShadowDissolved: request.isShadowDissolved === true, outlineFeatureMask: readRequestOutlineFeatureMask(request) };
			const key = requestKey(twin);
			if (!keySet.has(key)) {
				keySet.add(key);
				requests.push(twin);
			}
		}
		// LOD 교차 페이드 짝. (options.lodFade, 담은 것마다 디더를 넣은 칸과 몸 변형, 유니티 ShaderVariantCollection 에 LOD_FADE_CROSSFADE 를 켠 변형을 같이 넣는 꼴)
		if (options.lodFade === true) {
			const pairCount = requests.length;
			for (let index = 0; index < pairCount; ++index) {
				const request = requests[index];
				if (isLodFadedProgramRequest(request)) {
					continue;
				}
				const fadedFeatureMask = request.featureMask >= 0 ? request.featureMask | TOON_DRAW_FEATURE_LOD_FADE : request.featureMask;
				const faded = { material: request.material, instanceLayout: request.instanceLayout, featureMask: fadedFeatureMask, lightFeatureMask: request.lightFeatureMask, isPointLightListed: isListedProgramRequest(request), isBodyDrawn: request.isBodyDrawn, isMorphed: isMorphedProgramRequest(request), isLodFaded: true, isShadowAlphaTested: request.isShadowAlphaTested === true, isShadowDissolved: request.isShadowDissolved === true, outlineFeatureMask: readRequestOutlineFeatureMask(request) };
				const key = requestKey(faded);
				if (!keySet.has(key)) {
					keySet.add(key);
					requests.push(faded);
				}
			}
		}
		if (options.lodFade === true) {
			fakeShadowRequestList.push(...fakeShadowRequestList.filter((request) => !request.isLodFaded).map((request) => System.Object.assign({}, request, { isLodFaded: true })));
		}
		return { isAmbientOcclusion: isAmbientOcclusion, isAmbientOcclusionColored: isAmbientOcclusionColored, requests: requests, meshItemList: meshItemList, lineProgramList: lineProgramList, fakeShadowRequestList: fakeShadowRequestList };
	}

	//==============================================================================
	// 빛 묶음이 켜는 몸 기능 비트. (빛 낱말, 마지막에 셈한 빛 묶음과 판 번호가 같으면 다시 셈하지 않는다)
	//==============================================================================
	/**
	 * @param { ToonLightSet } lightSet - 빛 묶음.
	 * @param { Lightmap | null } [lightmap] - 그리기가 받을 라이트맵. (없으면 null)
	 * @param { boolean } [isAmbientOcclusionColored] - 모서리 어둠의 색을 받는 프레임인지. (기본은 지금 건 것, 미리 짓기는 후처리의 설정)
	 * @returns { number } 빛 낱말. (TOON_LIGHT_FEATURE_LIST 의 자리 i 가 비트 i)
	 * @private
	 */
	readLightFeatureMask(lightSet, lightmap = null, isAmbientOcclusionColored = this.isAmbientOcclusionColored()) {
		const occlusionMask = isAmbientOcclusionColored ? TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR : 0;
		if (this.#featureLightSet === lightSet && this.#featureLightVersion === lightSet.getVersion()) {
			return this.#featureLightMask | readEnvironmentFeatureMask(lightSet, lightmap) | occlusionMask;
		}
		const lightEnvironment = lightSet.getLightEnvironment();
		const lightResponse = lightSet.getLightResponse();
		const hasRampTexture = lightResponse.getRampTexture() !== null;
		const isSpecular = lightResponse.getSpecular().strength > 0;
		const lightMask = (hasRampTexture ? TOON_LIGHT_FEATURE_RAMP_TEXTURE : 0) | (lightResponse.getShadeRamp().positions.length >= 2 ? TOON_LIGHT_FEATURE_SHADE_STOPS : 0) | (lightResponse.getRimLight().power > 0 ? TOON_LIGHT_FEATURE_RIM : 0) | (lightResponse.getShadeRimLight().power > 0 ? TOON_LIGHT_FEATURE_SHADE_RIM : 0) | (lightResponse.isLightIntensityLimited() ? TOON_LIGHT_FEATURE_INTENSITY_LIMIT : 0) | readPointFeatureMask(lightEnvironment) | (isSpecular ? TOON_LIGHT_FEATURE_SPECULAR : 0) | readRampFeatureMask(lightResponse, hasRampTexture, isSpecular) | readEdgeLightFeatureMask(lightResponse);
		this.#featureLightSet = lightSet;
		this.#featureLightVersion = lightSet.getVersion();
		this.#featureLightMask = lightMask;
		return lightMask | readEnvironmentFeatureMask(lightSet, lightmap) | occlusionMask;
	}

	//==============================================================================
	// 미리 짓기 한 걸음. (컴파일이 끝난 것을 끝내 프로그램 칸에 넣는다, 프레임마다 부른다)
	//==============================================================================
	/**
	 * @param { Array<object> } unitList - prewarmDrawQueue 가 맡긴 칸. (끝낸 것은 이 배열에서 뺀다)
	 * @returns { boolean } 모두 끝났으면 true.
	 * @private
	 */
	advancePrewarm(unitList) {
		let finishBudget = SHADER_PREWARM_FINISH_PER_STEP;
		for (let index = 0; index < unitList.length;) {
			const unit = unitList[index];
			if (unit.lineProgram !== undefined) {
				// 갈래를 넣은 선의 판. (컴파일이 끝났으면 끝내 쓸 프로그램으로 둔다, 그릴 때 이미 끝냈으면 할 것이 없다)
				const lineProgram = unit.lineProgram;
				if (finishBudget > 0 && lineProgram.lineSource.isLineProgramBuildComplete(lineProgram.variantIndex)) {
					lineProgram.lineSource.finishLineProgramBuild(lineProgram.variantIndex);
					finishBudget -= 1;
					unitList.splice(index, 1);
				}
				else {
					index += 1;
				}
				continue;
			}
			if (unit.meshRequest !== undefined) {
				// 셰이더를 든 재질의 프로그램. (컴파일이 끝났으면 끝내 칸에 넣는다, 그릴 때 이미 끝냈거나 재질을 지웠으면 할 것이 없다)
				const meshPending = this.#programCache.getPendingBuild(ShaderProgramCache.readProgramKey(unit.meshRequest));
				if (meshPending !== undefined && (finishBudget <= 0 || !meshPending.isBuildComplete())) {
					index += 1;
					continue;
				}
				if (meshPending !== undefined) {
					this.readMeshProgramEntry(unit.meshRequest, unit.material);
					finishBudget -= 1;
				}
				unitList.splice(index, 1);
				continue;
			}
			if (unit.fakeShadowRequest !== undefined) {
				// 가짜 그림자. (컴파일이 끝났으면 끝내 칸에 넣는다, 그릴 때 이미 끝냈거나 재질을 지웠으면 할 것이 없다)
				const shadowPending = this.#programCache.getPendingBuild(unit.key);
				if (shadowPending !== undefined && (finishBudget <= 0 || !shadowPending.isBuildComplete())) {
					index += 1;
					continue;
				}
				if (shadowPending !== undefined) {
					const request = unit.fakeShadowRequest;
					this.readFakeShadowEntry(request.material, request.instanceLayout, request.isMorphed, request.isLodFaded, request.shadowVariant, request.pass, request.hasVertexColor);
					finishBudget -= 1;
				}
				unitList.splice(index, 1);
				continue;
			}
			if (unit.isDepthVariant === true || unit.isOutlineVariant === true) {
				// 알파 시험이나 디졸브 그림자 깊이, 바깥선 갈래. (기본 칸이 지어진 뒤 끝내 그 칸에 넣는다, 기본 칸을 짓지 못했으면 버린다)
				const variantKey = unit.isDepthVariant === true ? this.readDepthVariantKey(unit.material, unit.instanceLayout, unit.isMorphed, unit.isLodFaded, unit.depthVariant) : this.readOutlineVariantKey(unit.material, unit.instanceLayout, unit.isMorphed, unit.isLodFaded, unit.outlineFeatureMask);
				const variantPending = this.#programCache.getPendingBuild(variantKey);
				const setKey = this.readProgramKey(unit.material, unit.instanceLayout, false, -1, 0, unit.isMorphed, unit.isLodFaded);
				let isVariantDone = variantPending === undefined; // 그릴 때 이미 끝냈거나 머티리얼을 지웠다.
				if (!isVariantDone && !this.#programCache.hasPendingBuild(setKey)) {
					const programSet = this.#programSets.get(setKey);
					if (programSet === undefined || programSet === null) {
						this.deletePendingPrograms(this.takePendingBuild(variantKey)); // 쓰일 칸이 없다.
						isVariantDone = true;
					}
					else if (finishBudget > 0 && variantPending.isBuildComplete()) {
						if (unit.isDepthVariant === true) {
							this.readDepthVariantEntry(programSet, unit.material, unit.instanceLayout, unit.isMorphed, unit.isLodFaded, unit.depthVariant);
						}
						else {
							this.readOutlineVariantEntry(programSet, unit.material, unit.instanceLayout, unit.isMorphed, unit.isLodFaded, unit.outlineFeatureMask);
						}
						finishBudget -= 1;
						isVariantDone = true;
					}
				}
				if (isVariantDone) {
					unitList.splice(index, 1);
				}
				else {
					index += 1;
				}
				continue;
			}
			const key = this.readProgramKey(unit.material, unit.instanceLayout, unit.isAmbientOcclusion, unit.featureMask, unit.lightFeatureMask, unit.isMorphed, unit.isLodFaded, unit.isPointLightListed === true);
			const pending = this.#programCache.getPendingBuild(key);
			let isDone = false;
			if (pending === undefined) {
				isDone = true; // 그릴 때 이미 끝냈거나 머티리얼을 지웠다.
			}
			else if (!unit.isVariant) {
				const baseKey = this.readProgramKey(unit.material, unit.instanceLayout, false, -1, 0, unit.isMorphed, unit.isLodFaded);
				const isBaseWaiting = unit.isAmbientOcclusion && this.#programCache.hasPendingBuild(baseKey);
				if (!isBaseWaiting && finishBudget > 0 && pending.every((shaderProgram) => shaderProgram === null || shaderProgram.isBuildComplete())) {
					this.readProgramSetVariant(unit.material, unit.instanceLayout, unit.isAmbientOcclusion, unit.isMorphed, unit.isLodFaded);
					finishBudget -= 1;
					isDone = true;
				}
			}
			else {
				const setKey = this.readProgramKey(unit.material, unit.instanceLayout, unit.isAmbientOcclusion, -1, 0, unit.isMorphed, unit.isLodFaded);
				if (!this.#programCache.hasPendingBuild(setKey)) {
					const programSet = this.#programSets.get(setKey);
					if (programSet === undefined || programSet === null || programSet.isShared === true) {
						this.deletePendingPrograms(this.takePendingBuild(key)); // 쓰일 몸이 없다.
						isDone = true;
					}
					else if (finishBudget > 0 && pending.isBuildComplete()) {
						this.readSolidVariant(programSet, unit.material, unit.instanceLayout, unit.featureMask, unit.lightFeatureMask, unit.isPointLightListed === true);
						finishBudget -= 1;
						isDone = true;
					}
				}
			}
			if (isDone) {
				unitList.splice(index, 1);
			}
			else {
				index += 1;
			}
		}
		if (unitList.length > 0) {
			this.#programCache.flush(); // 그리지 않는 프레임에도 맡긴 짓기가 나아가게 명령을 보낸다.
		}
		return unitList.length === 0;
	}

	//==============================================================================
	// 머티리얼의 프로그램 지우기. (모든 인스턴스 꼴의 것, 다시 그리면 새로 짓는다)
	//==============================================================================
	/**
	 * @param { MaterialBase } material - 프로그램을 지울 머티리얼. (LitMaterial 과 UnlitMaterial 도 받는다, 조각이 없는 재질은 프로그램을 나눠 써 지울 것이 없다)
	 */
	deleteMaterial(material) {
		this.#lastProgramKey = null;
		const prefix = `${material.getId()}/`;
		this.#programCache.deleteMaterialPendingBuilds(material);
		for (const [key, programSet] of System.Array.from(this.#programSets.entries())) {
			if (!key.startsWith(prefix)) {
				continue;
			}
			this.deleteProgramSet(programSet);
			this.#programSets.delete(key);
		}
		this.#lastMeshProgram = null;
		for (const [key, entry] of System.Array.from(this.#meshPrograms.entries())) {
			if (key.startsWith(prefix)) {
				ShaderProgramCache.deletePrograms(entry !== null ? entry.program : null);
				this.#meshPrograms.delete(key);
			}
		}
		this.#lastFakeShadowProgram = null;
		for (const [key, entry] of System.Array.from(this.#fakeShadowPrograms.entries())) {
			if (key.startsWith(prefix)) {
				ShaderProgramCache.deletePrograms(entry !== null ? entry.program : null);
				this.#fakeShadowPrograms.delete(key);
			}
		}
	}

	//==============================================================================
	// 그리기가 쓰는 몸 기능 갈래 비트. (그리기 낱말, 그리기 꼴의 비트에 모프 비트를 더한다, 빛 낱말은 readLightFeatureMask)
	//==============================================================================
	/**
	 * @param { Array<any> } state - readDrawEntry 의 푼 칸.
	 * @param { boolean } [isMorphed] - 모프 타깃을 쓰는 그리기인지. (기본 false, 참이면 모프 비트를 더한다, readActiveMorphWeights)
	 * @param { boolean } [isShadowReceived] - 해 그림자를 받는 때인지. (기본은 받을 그림자가 있는지, 미리 짓기는 그림자 판을 걸기 전에도 참)
	 * @returns { number } 그리기 낱말. (모프 비트를 뺀 나머지가 TOON_DRAW_FEATURE_ALL 이고 빛 낱말이 TOON_LIGHT_FEATURE_ALL 이면 전부 쓰는 기본 프로그램)
	 * @private
	 */
	readFeatureMask(state, isMorphed = false, isShadowReceived = this.readActiveShadowInput() !== null) {
		// 그림자 입력이 없을 때 그림자 갈래를 빼면 맥 크롬에서 툰 예제 하나(toonview)가 8 화소 1 단계 달라져(컴파일러가 식을 다르게 접음) 비트에 넣지 않는다. 그리기 꼴의 receivesShadow false 만 뺀다.
		// 품질 항목 toonFeatureMask 가 덜어 낸 갈래는 끈다. (그 갈래를 지운 몸 변형으로 그린다)
		const featureMask = (state[DRAW_STATE_FEATURE_BITS] & ~this.#qualityDrawFeatureMask) | (isMorphed ? TOON_DRAW_FEATURE_MORPH : 0);
		// 그림자 꿰뚫음은 받을 그림자가 없거나 껐으면 끈다. 캐릭터 칸이 있는 판은 받는 몸이 모두 칸 자리로 읽는다. (receivesCharacterShadow 를 켠 그리기는 판을 걸기 전의 미리 짓기에서도 켠 것으로 본다)
		if ((featureMask & TOON_DRAW_FEATURE_SHADOW) === 0 || !isShadowReceived) {
			return featureMask & ~TOON_DRAW_FEATURE_SHADOW_EXTINCTION;
		}
		const shadowMask = this.#isShadowExtinctionEnabled ? featureMask : featureMask & ~TOON_DRAW_FEATURE_SHADOW_EXTINCTION;
		const shadowInput = this.readActiveShadowInput();
		const isCharacterShadow = shadowInput !== null ? shadowInput.characterInput !== null : state[DRAW_STATE_RECEIVES_CHARACTER_SHADOW];
		return isCharacterShadow ? shadowMask | TOON_DRAW_FEATURE_CHARACTER_SHADOW : shadowMask;
	}

	//==============================================================================
	// 쓰는 기능 갈래만 남긴 몸 프로그램 칸 반환. (없으면 짓는다, 짓지 못하면 기본 몸 칸)
	//==============================================================================
	/**
	 * @param { object } programSet - readProgramSet 의 칸.
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @param { boolean } [isPointLightListed] - 물체마다의 점광 번호 목록을 도는 몸인지. (점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많은 장면, 기본 false)
	 * @returns { object | null } 몸 프로그램 칸. (모든 갈래를 켠 몸이 없고 변형도 짓지 못하면 null)
	 * @private
	 */
	readSolidVariant(programSet, material, instanceLayout, featureMask, lightFeatureMask, isPointLightListed = false) {
		if (isPointLightListed) {
			return this.readListedSolidVariant(programSet, material, instanceLayout, featureMask, lightFeatureMask);
		}
		// 모프 비트는 programSet 이 이미 고른 것이다. (모프 칸이면 그 칸의 몸이 전부 켠 몸)
		if (isFullFeatureMask(featureMask, lightFeatureMask) || programSet.isShared === true) {
			return programSet.solid;
		}
		let variants = programSet.variants;
		if (variants === undefined) {
			variants = new System.Map();
			programSet.variants = variants;
		}
		const variantKey = featureMask * TOON_LIGHT_FEATURE_KEY_SCALE + lightFeatureMask;
		let entry = variants.get(variantKey);
		if (entry !== undefined) {
			return entry;
		}
		entry = programSet.solid;
		// 모든 갈래를 켠 몸이 샘플러 한도를 넘어 없으면 기다릴 몸이 없다. (변형을 그 자리에서 끝내 쓴다)
		const isFallbackReady = programSet.solid !== null;
		// 더하는 갈래를 켠 변형은 기본 몸에 그 갈래가 없어 대신 그리면 화면이 다르다. (맡기지 않고 그 자리에서 끝내 쓴다, 미리 짓기가 맡겨 둔 것은 그것을 끝낸다)
		const isFallbackSame = isFallbackReady && (featureMask & TOON_DRAW_FEATURE_ADDED) === 0 && (lightFeatureMask & TOON_LIGHT_FEATURE_ADDED) === 0;
		try {
			const isAmbientOcclusion = programSet.isAmbientOcclusion === true;
			// 미리 짓기가 컴파일을 맡겨 둔 것이 있으면 그것을 끝내 쓴다.
			const pendingKey = this.readProgramKey(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask);
			const pendingProgram = this.#programCache.getPendingBuild(pendingKey);
			// 점광 세 갈래를 좁힌 변형이 없고 넓힌 변형이 지어져 있으면 그것으로 그린다. (미리 짓기가 점광이 나타날 때를 위해 지은 것, 화면이 같다, 칸에 넣지 않아 다음 그리기도 여기서 고른다)
			const wideLightFeatureMask = readWidePointFeatureMask(lightFeatureMask);
			const wideEntry = wideLightFeatureMask !== lightFeatureMask ? variants.get(featureMask * TOON_LIGHT_FEATURE_KEY_SCALE + wideLightFeatureMask) : undefined;
			const isWideReady = wideEntry !== undefined && wideEntry !== null && wideEntry !== programSet.solid; // 짓다 실패해 기본 몸을 넣어 둔 칸은 넓힌 변형으로 치지 않는다.
			if (pendingProgram === undefined && isWideReady) {
				return wideEntry;
			}
			// 찍기 모드는 그 자리에서 짓는다. (병렬 컴파일이 끝나는 때는 실제 시간이라 맡기면 기본 몸으로 그리는 프레임 수가 실행마다 달라진다, 러스트 판과 같다, ShaderProgramCache.isAsyncBuildActive)
			const isAsyncProgramBuild = this.#programCache.isAsyncBuildActive();
			if (pendingProgram !== undefined && isAsyncProgramBuild && !pendingProgram.isBuildComplete() && isFallbackSame) {
				return isWideReady ? wideEntry : programSet.solid; // 아직 짓는 중이면 넓힌 변형이나 전부 켠 기본 몸(같은 화면)으로 그리고 칸에 넣지 않는다. 다음 그리기에 다시 묻는다.
			}
			if (pendingProgram === undefined && isAsyncProgramBuild && isFallbackSame && this.#programCache.isParallelCompileSupported()) {
				// 처음 보는 변형은 컴파일만 맡기고 이번 프레임은 기본 몸으로 그려 프레임을 막지 않는다.
				this.#programCache.setPendingBuild(pendingKey, this.startSolidVariant(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, true));
				return programSet.solid;
			}
			let solidProgram = this.takePendingBuild(pendingKey);
			if (solidProgram === null) {
				solidProgram = this.startSolidVariant(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, false);
			}
			solidProgram.finishBuild();
			this.prepareSolidProgram(solidProgram, isAmbientOcclusion);
			entry = { program: solidProgram, kind: ToonProgramKind.solid, lightSet: null, lightVersion: -1, isShadowDepthRead: (lightFeatureMask & TOON_LIGHT_FEATURE_SHADOW_COMPARE) === 0 || (featureMask & TOON_DRAW_FEATURE_SHADOW_EXTINCTION) !== 0, featureMask: featureMask, lightFeatureMask: lightFeatureMask };
		}
		catch (error) {
			if (isFallbackReady) {
				System.console.error(`ToonRenderer: 기능 갈래 ${featureMask}/${lightFeatureMask} 의 몸 셰이더를 짓지 못해 기본 몸 셰이더로 그립니다.`, error);
			}
			else {
				// 기본 몸이 없으면 그리기를 건너뛴다. 셰이더 탓이면 게임에 한 번 알리고 기억하고, 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
				const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
				System.console.error(`ToonRenderer: 머티리얼 ${name} 의 기능 갈래 ${featureMask}/${lightFeatureMask} 몸 셰이더를 짓지 못해 그리기를 건너뜁니다.`, error);
				if (!reportShaderBuildFailure(this.getWebGL2RenderingContext(), `ToonRenderer.${name}`, error)) {
					return null;
				}
			}
		}
		variants.set(variantKey, entry);
		return entry;
	}

	//==============================================================================
	// 물체마다의 점광 번호 목록을 도는 몸 프로그램 칸 반환. (readSolidVariant 의 점광이 많은 장면 길)
	// - 짓는 동안은 이미 지은 보통 변형이나 전부 켠 기본 몸으로 그린다. 그 몸에는 고른 점광 여덟을 유니폼에 모아 올린다. (applyDrawPointLights, 묶어 그린 인스턴스는 묶음 전체가 같은 여덟을 받는다)
	// - 대신 그릴 몸이 없거나 찍기 모드면 그 자리에서 짓는다. 짓지 못하면 보통 변형으로 그린다.
	//==============================================================================
	/**
	 * @param { object } programSet - readProgramSet 의 칸.
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @returns { object | null } 몸 프로그램 칸.
	 * @private
	 */
	readListedSolidVariant(programSet, material, instanceLayout, featureMask, lightFeatureMask) {
		if (programSet.isShared === true) {
			// 모서리 어둠 몸을 짓지 못한 칸은 기본 칸의 것을 쓴다.
			return programSet.baseProgramSet !== undefined ? this.readListedSolidVariant(programSet.baseProgramSet, material, instanceLayout, featureMask, lightFeatureMask) : programSet.solid;
		}
		if (programSet.variants === undefined) {
			programSet.variants = new System.Map();
		}
		const variants = programSet.variants;
		const listedKey = readListedVariantKey(featureMask, lightFeatureMask);
		let entry = variants.get(listedKey);
		if (entry !== undefined) {
			return entry !== null ? entry : this.readSolidVariant(programSet, material, instanceLayout, featureMask, lightFeatureMask);
		}
		const isAmbientOcclusion = programSet.isAmbientOcclusion === true;
		const pendingKey = this.readProgramKey(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, undefined, undefined, true);
		const plainEntry = variants.get(featureMask * TOON_LIGHT_FEATURE_KEY_SCALE + lightFeatureMask);
		const isAdded = (featureMask & TOON_DRAW_FEATURE_ADDED) !== 0 || (lightFeatureMask & TOON_LIGHT_FEATURE_ADDED) !== 0;
		const fallbackEntry = plainEntry !== undefined && plainEntry !== null ? plainEntry : (isAdded ? null : programSet.solid);
		entry = null;
		try {
			const isDeferred = fallbackEntry !== null && this.#programCache.isAsyncBuildActive();
			const pendingProgram = this.#programCache.getPendingBuild(pendingKey);
			if (isDeferred && pendingProgram !== undefined && !pendingProgram.isBuildComplete()) {
				return fallbackEntry;
			}
			if (isDeferred && pendingProgram === undefined && this.#programCache.isParallelCompileSupported()) {
				this.#programCache.setPendingBuild(pendingKey, this.startSolidVariant(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, true, true));
				return fallbackEntry;
			}
			let solidProgram = this.takePendingBuild(pendingKey);
			if (solidProgram === null) {
				solidProgram = this.startSolidVariant(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, false, true);
			}
			solidProgram.finishBuild();
			this.prepareSolidProgram(solidProgram, isAmbientOcclusion);
			const isListed = PointLightList.bindProgramBlocks(this.getWebGL2RenderingContext(), solidProgram); // 재질 조각이 점광 유니폼을 직접 읽으면 보통 글로 지어져 거짓이다.
			entry = { program: solidProgram, kind: ToonProgramKind.solid, lightSet: null, lightVersion: -1, isShadowDepthRead: (lightFeatureMask & TOON_LIGHT_FEATURE_SHADOW_COMPARE) === 0 || (featureMask & TOON_DRAW_FEATURE_SHADOW_EXTINCTION) !== 0, featureMask: featureMask, lightFeatureMask: lightFeatureMask, isPointLightListed: isListed };
		}
		catch (error) {
			if (this.getWebGL2RenderingContext().isContextLost()) {
				return null; // 되살린 뒤 다시 짓는다.
			}
			System.console.warn(`ToonRenderer: 기능 갈래 ${featureMask}/${lightFeatureMask} 의 점광 번호 목록 몸을 짓지 못해 보통 몸으로 그립니다.`, error);
		}
		variants.set(listedKey, entry);
		return entry !== null ? entry : this.readSolidVariant(programSet, material, instanceLayout, featureMask, lightFeatureMask);
	}

	//==============================================================================
	// 기능 갈래 몸 프로그램의 컴파일 시작. (isDeferred 면 결과를 확인하지 않고 맡기기만 한다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸 프로그램인지.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @param { boolean } isDeferred - 컴파일만 맡길 때 true.
	 * @param { boolean } [isPointLightListed] - 물체마다의 점광 번호 목록을 도는 몸인지. (기본 false)
	 * @returns { ShaderProgram } 지은 몸 프로그램.
	 * @private
	 */
	startSolidVariant(material, instanceLayout, isAmbientOcclusion, featureMask, lightFeatureMask, isDeferred, isPointLightListed = false) {
		const request = { pass: ShaderPass.forward, material: material, instanceLayout: instanceLayout, materialKeywordMask: featureMask, sceneKeywordMask: lightFeatureMask, isAmbientOcclusion: isAmbientOcclusion, isMorphed: (featureMask & TOON_DRAW_FEATURE_MORPH) !== 0, isLodFaded: (featureMask & TOON_DRAW_FEATURE_LOD_FADE) !== 0, colorSpace: this.getColorSpace(), isPointLightListed: isPointLightListed };
		return this.#programCache.startProgram(TOON_SHADER, request, isDeferred);
	}

	//==============================================================================
	// 그림자 깊이 갈래 프로그램의 열쇠. (모서리 어둠과 상관없이 기본 칸의 것, 미리 짓기가 맡긴 칸의 열쇠)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 프로그램 칸인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 프로그램 칸인지.
	 * @param { number } depthVariant - 그림자 깊이 칸 번호. (DEPTH_VARIANT_ALPHA_TEST 1, DEPTH_VARIANT_DISSOLVE 2, DEPTH_VARIANT_UV_MOTION 4 의 합)
	 * @returns { string } 열쇠. (툰 셰이더 그림자 깊이 패스의 알파 시험, 디졸브 열쇠)
	 * @private
	 */
	readDepthVariantKey(material, instanceLayout, isMorphed, isLodFaded, depthVariant) {
		return ShaderProgramCache.readProgramKey(System.Object.assign({ shader: TOON_SHADER }, this.createDepthVariantRequest(material, instanceLayout, isMorphed, isLodFaded, depthVariant)));
	}

	//==============================================================================
	// 그림자 깊이 갈래 프로그램의 짓기 요청. (디졸브와 텍스처 좌표의 움직임은 재질 낱말의 그 비트로 넘긴다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 타깃을 넣은 프로그램인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣은 프로그램인지.
	 * @param { number } depthVariant - 그림자 깊이 칸 번호.
	 * @returns { object } Shader.readProgramSources 의 요청.
	 * @private
	 */
	createDepthVariantRequest(material, instanceLayout, isMorphed, isLodFaded, depthVariant) {
		const keywordMask = ((depthVariant & DEPTH_VARIANT_DISSOLVE) !== 0 ? TOON_DRAW_FEATURE_DISSOLVE : 0) | ((depthVariant & DEPTH_VARIANT_UV_MOTION) !== 0 ? TOON_DRAW_FEATURE_UV_MOTION : 0);
		return { pass: ShaderPass.shadowCaster, material: material, instanceLayout: instanceLayout, isMorphed: isMorphed, isLodFaded: isLodFaded, isAlphaTested: (depthVariant & DEPTH_VARIANT_ALPHA_TEST) !== 0, materialKeywordMask: keywordMask !== 0 ? keywordMask : -1, sceneKeywordMask: keywordMask !== 0 ? 0 : -1, colorSpace: this.getColorSpace() };
	}

	//==============================================================================
	// 그림자 깊이 갈래 프로그램의 컴파일 시작. (isDeferred 면 결과를 확인하지 않고 맡기기만 한다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 타깃을 넣은 프로그램인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣은 프로그램인지.
	 * @param { number } depthVariant - 그림자 깊이 칸 번호.
	 * @param { boolean } isDeferred - 컴파일만 맡길 때 true.
	 * @returns { ShaderProgram } 지은 프로그램.
	 * @private
	 */
	startDepthVariant(material, instanceLayout, isMorphed, isLodFaded, depthVariant, isDeferred) {
		return this.#programCache.startProgram(TOON_SHADER, this.createDepthVariantRequest(material, instanceLayout, isMorphed, isLodFaded, depthVariant), isDeferred);
	}

	//==============================================================================
	// 그림자 깊이 갈래 프로그램 칸 반환. (alphaCutoff 나 디졸브를 준 그리기의 그림자 깊이, 처음 쓸 때 짓는다, 짓지 못하면 갈래 없는 그림자 깊이 칸)
	// - 유니티 URP ShadowCaster 의 _ALPHATEST_ON 변형 꼴이다. 갈래를 켜지 않은 그리기는 지금 그림자 깊이 칸 그대로 쓴다. (비용과 화면 그대로)
	// - 모서리 어둠 칸은 바깥선, 그림자 깊이처럼 기본 칸의 것을 같이 쓴다.
	// - 짓기를 맡긴 것이 끝나지 않았으면 여기서 끝낸다. (갈래 없는 그림자로 대신 그리면 그림자 모양이 다르다)
	//==============================================================================
	/**
	 * @param { object } programSet - readProgramSet 의 칸.
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 프로그램 칸인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 프로그램 칸인지.
	 * @param { number } depthVariant - 그림자 깊이 칸 번호. (0 이면 기본 깊이 칸)
	 * @returns { object } 그림자 깊이 프로그램 칸. ({ program, kind, lightSet, lightVersion }, kind 는 ToonProgramKind.depth)
	 * @private
	 */
	readDepthVariantEntry(programSet, material, instanceLayout, isMorphed, isLodFaded, depthVariant) {
		const depthProgramSet = programSet.isAmbientOcclusion === true ? programSet.baseProgramSet : programSet;
		if (depthVariant === 0) {
			return depthProgramSet.depth;
		}
		if (depthProgramSet.depthVariants === undefined) {
			depthProgramSet.depthVariants = new System.Map();
		}
		const variantEntry = depthProgramSet.depthVariants.get(depthVariant);
		if (variantEntry !== undefined) {
			return variantEntry;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let entry = depthProgramSet.depth;
		try {
			let depthProgram = this.takePendingBuild(this.readDepthVariantKey(material, instanceLayout, isMorphed, isLodFaded, depthVariant));
			if (depthProgram === null) {
				depthProgram = this.startDepthVariant(material, instanceLayout, isMorphed, isLodFaded, depthVariant, false);
			}
			depthProgram.finishBuild();
			const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			depthProgram.useProgram();
			for (const [samplerName, unit] of [["baseColorTexture", BASE_COLOR_TEXTURE_UNIT], ["controlTexture", CONTROL_TEXTURE_UNIT], ["uvMotionMaskTexture", UV_MOTION_MASK_TEXTURE_UNIT]]) {
				const location = depthProgram.getUniformLocation(samplerName);
				if (location !== null) {
					webGL2RenderingContext.uniform1i(location, unit);
				}
			}
			for (const [blockName, binding] of [[MATERIAL_BLOCK_NAME, MATERIAL_BLOCK_BINDING], [FRAME_BLOCK_NAME, FRAME_BLOCK_BINDING]]) {
				const blockIndex = webGL2RenderingContext.getUniformBlockIndex(depthProgram.getProgram(), blockName);
				if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
					webGL2RenderingContext.uniformBlockBinding(depthProgram.getProgram(), blockIndex, binding);
				}
			}
			webGL2RenderingContext.useProgram(previousProgram);
			entry = { program: depthProgram, kind: ToonProgramKind.depth, lightSet: null, lightVersion: -1 };
		}
		catch (error) {
			const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
			System.console.error(`ToonRenderer: 머티리얼 ${name} 의 그림자 깊이 갈래 ${depthVariant} (1 알파 시험, 2 디졸브, 4 텍스처 좌표의 움직임) 셰이더를 짓지 못해 갈래 없이 그림자를 그립니다.`, error);
			// 셰이더 탓이면 게임에 한 번 알리고 기억한다. 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
			if (!reportShaderBuildFailure(webGL2RenderingContext, `ToonRenderer.${name}`, error)) {
				return depthProgramSet.depth;
			}
		}
		depthProgramSet.depthVariants.set(depthVariant, entry);
		return entry;
	}

	//==============================================================================
	// 바깥선 갈래 프로그램의 열쇠. (모서리 어둠과 상관없이 기본 칸의 것, 미리 짓기가 맡긴 칸의 열쇠)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 프로그램 칸인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 프로그램 칸인지.
	 * @param { number } outlineFeatureMask - 바깥선 낱말.
	 * @returns { string } 열쇠.
	 * @private
	 */
	readOutlineVariantKey(material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask) {
		return ShaderProgramCache.readProgramKey({ shader: TOON_SHADER, material: material, instanceLayout: instanceLayout, pass: ShaderPass.outline, isMorphed: isMorphed, isLodFaded: isLodFaded, materialKeywordMask: outlineFeatureMask, sceneKeywordMask: 0 });
	}

	//==============================================================================
	// 바깥선 갈래 프로그램의 컴파일 시작. (isDeferred 면 결과를 확인하지 않고 맡기기만 한다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 타깃을 넣은 프로그램인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣은 프로그램인지.
	 * @param { number } outlineFeatureMask - 바깥선 낱말.
	 * @param { boolean } isDeferred - 컴파일만 맡길 때 true.
	 * @returns { ShaderProgram } 지은 프로그램.
	 * @private
	 */
	startOutlineVariant(material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask, isDeferred) {
		return this.#programCache.startProgram(TOON_SHADER, { pass: ShaderPass.outline, material: material, instanceLayout: instanceLayout, isMorphed: isMorphed, isLodFaded: isLodFaded, materialKeywordMask: outlineFeatureMask, sceneKeywordMask: 0, colorSpace: this.getColorSpace() }, isDeferred);
	}

	//==============================================================================
	// 그리기가 쓰는 바깥선 갈래 비트. (바깥선 낱말, 꼭짓점 깊이 밀기는 껍데기 깊이 밀기 버퍼가 있는 모형만)
	//==============================================================================
	/**
	 * @param { Array<any> } state - readDrawEntry 의 푼 칸.
	 * @param { object } mesh - 모형.
	 * @returns { number } 바깥선 낱말. (0 이면 기본 바깥선)
	 * @private
	 */
	readOutlineFeatureMask(state, mesh) {
		return state[DRAW_STATE_OUTLINE_FEATURE_BITS] | (state[DRAW_STATE_OUTLINE_VERTEX_DEPTH_SCALE] !== 0 && mesh.outlineDepthBuffer !== undefined && mesh.outlineDepthBuffer !== null ? TOON_OUTLINE_FEATURE_VERTEX_DEPTH : 0);
	}

	//==============================================================================
	// 두 낱말의 디졸브 비트를 켜거나 끄기. (미리 짓기가 디졸브를 넣은 변형과 뺀 변형을 둘 다 짓는다)
	//==============================================================================
	/**
	 * @param { number } featureMask - 그리기 낱말. (몸을 그리지 않으면 -1, 그대로 돌려준다)
	 * @param { number } outlineFeatureMask - 바깥선 낱말.
	 * @param { boolean } isDissolved - 켤지.
	 * @param { boolean } hasOutline - 바깥선 껍데기를 그리는지. (아니면 바깥선 낱말 0)
	 * @returns { { featureMask: number, outlineFeatureMask: number } } 바꾼 두 낱말.
	 * @private
	 */
	applyDissolveFeatureBits(featureMask, outlineFeatureMask, isDissolved, hasOutline) {
		return {
			featureMask: featureMask < 0 ? featureMask : (isDissolved ? featureMask | TOON_DRAW_FEATURE_DISSOLVE : featureMask & ~TOON_DRAW_FEATURE_DISSOLVE),
			outlineFeatureMask: !hasOutline ? 0 : (isDissolved ? outlineFeatureMask | TOON_OUTLINE_FEATURE_DISSOLVE : outlineFeatureMask & ~TOON_OUTLINE_FEATURE_DISSOLVE),
		};
	}

	//==============================================================================
	// 바깥선 갈래 프로그램 칸 반환. (바깥선 낱말이 0 이 아닌 그리기의 바깥선, 처음 쓸 때 짓는다, 짓지 못하면 기본 바깥선 칸)
	// - 유니티 셰이더 변형처럼 켠 갈래만 넣은 프로그램이다. 갈래를 쓰지 않는 그리기는 지금 바깥선 칸 그대로 쓴다. (비용과 화면 그대로)
	// - 모서리 어둠 칸은 기본 칸의 것을 같이 쓴다. (바깥선, 그림자 깊이처럼)
	// - 미리 짓기가 맡겨 둔 것이 있으면 그것을 끝내 쓴다. (갈래 없는 바깥선으로 대신 그리면 선이 다르다)
	//==============================================================================
	/**
	 * @param { object } programSet - readProgramSet 의 칸.
	 * @param { ToonMaterial | null } material - 머티리얼.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 프로그램 칸인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 프로그램 칸인지.
	 * @param { number } outlineFeatureMask - 바깥선 낱말. (0 이면 기본 바깥선 칸)
	 * @returns { object } 바깥선 프로그램 칸. ({ program, kind, lightSet, lightVersion }, kind 는 ToonProgramKind.outline)
	 * @private
	 */
	readOutlineVariantEntry(programSet, material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask) {
		const outlineProgramSet = programSet.isAmbientOcclusion === true ? programSet.baseProgramSet : programSet;
		if (outlineFeatureMask === 0) {
			return outlineProgramSet.outline;
		}
		if (outlineProgramSet.outlineVariants === undefined) {
			outlineProgramSet.outlineVariants = new System.Map();
		}
		const variantEntry = outlineProgramSet.outlineVariants.get(outlineFeatureMask);
		if (variantEntry !== undefined) {
			return variantEntry;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let entry = outlineProgramSet.outline;
		try {
			let outlineProgram = this.takePendingBuild(this.readOutlineVariantKey(material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask));
			if (outlineProgram === null) {
				outlineProgram = this.startOutlineVariant(material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask, false);
			}
			outlineProgram.finishBuild();
			const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			outlineProgram.useProgram();
			for (const [samplerName, unit] of [["outlineWidthTexture", OUTLINE_WIDTH_TEXTURE_UNIT], ["outlineColorTexture", OUTLINE_COLOR_TEXTURE_UNIT], ["baseColorTexture", BASE_COLOR_TEXTURE_UNIT], ["controlTexture", CONTROL_TEXTURE_UNIT], ["uvMotionMaskTexture", UV_MOTION_MASK_TEXTURE_UNIT]]) {
				const location = outlineProgram.getUniformLocation(samplerName);
				if (location !== null) {
					webGL2RenderingContext.uniform1i(location, unit);
				}
			}
			for (const [blockName, binding] of [[OUTLINE_BLOCK_NAME, OUTLINE_BLOCK_BINDING], [FRAME_BLOCK_NAME, FRAME_BLOCK_BINDING]]) {
				const blockIndex = webGL2RenderingContext.getUniformBlockIndex(outlineProgram.getProgram(), blockName);
				if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
					webGL2RenderingContext.uniformBlockBinding(outlineProgram.getProgram(), blockIndex, binding);
				}
			}
			webGL2RenderingContext.useProgram(previousProgram);
			entry = { program: outlineProgram, kind: ToonProgramKind.outline, lightSet: null, lightVersion: -1 };
		}
		catch (error) {
			const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
			System.console.error(`ToonRenderer: 머티리얼 ${name} 의 바깥선 갈래 ${outlineFeatureMask} 셰이더를 짓지 못해 기본 바깥선으로 그립니다.`, error);
			// 셰이더 탓이면 게임에 한 번 알리고 기억한다. 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
			if (!reportShaderBuildFailure(webGL2RenderingContext, `ToonRenderer.${name}`, error)) {
				return outlineProgramSet.outline;
			}
		}
		outlineProgramSet.outlineVariants.set(outlineFeatureMask, entry);
		return entry;
	}

	//==============================================================================
	// 디졸브 유니폼 올리고 컨트롤 텍스처 묶기. (디졸브 갈래를 넣은 몸, 바깥선, 그림자 깊이 프로그램이 같은 값을 읽는다, 같은 값이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { Array<any> } state - readDrawEntry 의 푼 칸.
	 * @param { object } options - 그리기 꼴.
	 * @param { boolean } [isTransparent] - 남김을 불투명도에 곱하는 그리기인지. (기본은 비치는 그리기인지)
	 * @private
	 */
	uploadDissolveUniforms(shaderProgram, state, options, isTransparent = state[DRAW_STATE_IS_TRANSPARENT]) {
		const values = DISSOLVE_UNIFORM_VALUES;
		writeDissolveUniformValues(values, options, isTransparent);
		for (let index = 0; index < DISSOLVE_UNIFORM_NAMES.length; ++index) {
			const offset = index * 4;
			this.writeUniformFloats(shaderProgram, DISSOLVE_UNIFORM_NAMES[index], 4, values[offset], values[offset + 1], values[offset + 2], values[offset + 3]);
		}
		this.bindTextureUnit(CONTROL_TEXTURE_UNIT, state[DRAW_STATE_CONTROL_TEXTURE]);
	}

	//==============================================================================
	// 텍스처 좌표 움직임의 유니폼과 마스크. (그 갈래를 넣은 프로그램만)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { object } uvMotion - 푼 칸의 움직임. (null 이 아닌 것)
	 * @private
	 */
	uploadUvMotionUniforms(shaderProgram, uvMotion) {
		const values = UV_MOTION_VALUES;
		writeUvMotionUniformValues(values, uvMotion);
		this.writeUniformFloats(shaderProgram, "uvMotion", 3, values[0], values[1], values[2]);
		this.writeUniformFloats(shaderProgram, "uvMotionBasis", 4, values[3], values[4], values[5], values[6]);
		this.bindTextureUnit(UV_MOTION_MASK_TEXTURE_UNIT, readUvMotionMaskTexture(uvMotion));
	}

	//==============================================================================
	// 미리 짓기가 맡겨 둔 프로그램 꺼내기. (꺼내면 맡긴 칸에서 빠진다, 없으면 null)
	//==============================================================================
	/**
	 * @param { string } key - readProgramKey 의 열쇠.
	 * @returns { any } 맡겨 둔 프로그램. (프로그램 칸의 열쇠면 배열, 기능 갈래 몸이면 하나, 없으면 null)
	 * @private
	 */
	takePendingBuild(key) {
		return this.#programCache.takePendingBuild(key);
	}

	//==============================================================================
	// 맡겨 둔 프로그램 지우기. (쓰지 않게 된 것, null 이면 하지 않는다)
	//==============================================================================
	/**
	 * @param { Array<ShaderProgram> | ShaderProgram | null } pending - 맡겨 둔 프로그램.
	 * @private
	 */
	deletePendingPrograms(pending) {
		ShaderProgramCache.deletePrograms(pending);
	}

	//==============================================================================
	// 세 프로그램 지우기.
	//==============================================================================
	/**
	 * @param { object | null } programSet - createProgramSet 의 결과. (null 이면 하지 않는다)
	 * @private
	 */
	deleteProgramSet(programSet) {
		if (programSet === null) {
			return;
		}
		if (programSet.variants !== undefined) {
			for (const entry of programSet.variants.values()) {
				if (entry !== null && entry !== programSet.solid) {
					entry.program.destroy();
				}
			}
			programSet.variants.clear();
		}
		// 모서리 어둠 칸은 몸만 제 것이다. (바깥선과 그림자 깊이는 기본 칸이 지운다, 짓지 못해 기본 칸을 빌린 것은 몸도 빌린 것)
		if (programSet.isAmbientOcclusion === true) {
			if (programSet.isShared !== true && programSet.solid !== null) {
				programSet.solid.program.destroy();
			}
			return;
		}
		if (programSet.solid !== null) {
			programSet.solid.program.destroy();
		}
		programSet.outline.program.destroy();
		programSet.depth.program.destroy();
		// 그림자 깊이 갈래 프로그램은 처음 쓸 때 지은 것만 제 것이다. (짓지 못해 그림자 깊이를 빌린 것은 지우지 않는다)
		if (programSet.depthVariants !== undefined) {
			for (const depthEntry of programSet.depthVariants.values()) {
				if (depthEntry !== programSet.depth) {
					depthEntry.program.destroy();
				}
			}
			programSet.depthVariants.clear();
		}
		// 바깥선 갈래 프로그램도 처음 쓸 때 지은 것만 제 것이다. (짓지 못해 바깥선을 빌린 것은 지우지 않는다)
		if (programSet.outlineVariants !== undefined) {
			for (const outlineEntry of programSet.outlineVariants.values()) {
				if (outlineEntry !== programSet.outline) {
					outlineEntry.program.destroy();
				}
			}
			programSet.outlineVariants.clear();
		}
	}

	//==============================================================================
	// 빛 묶음 짓기. (그리기마다 options.lightSet 으로 줄 것, 기본 빛과 같은 값으로 시작)
	//==============================================================================
	/**
	 * @returns { ToonLightSet } 기본 빛과 같은 값으로 시작하는 새 빛 묶음.
	 */
	createLightSet() {
		return new ToonLightSet();
	}

	//==============================================================================
	// 기본 빛 묶음 반환.
	//==============================================================================
	/**
	 * @returns { ToonLightSet } 기본 빛 묶음.
	 */
	getLightSet() {
		return this.#lightSet;
	}

	//==============================================================================
	// 모프 유니폼 올리기와 텍스처 묶기. (모프 칸 프로그램을 use 한 뒤, morph 가 null 이면 타깃 수 0 으로 모프를 끈다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램. (TOON_MORPH_GLSL 을 넣은 것)
	 * @param { object | null } morph - 모형의 morph 나 outlineMorph.
	 * @param { ArrayLike<number> } morphWeights - 타깃 차례의 가중치. (readActiveMorphWeights)
	 * @private
	 */
	uploadMorphUniforms(shaderProgram, morph, morphWeights) {
		// 샘플러는 모프를 끄는 그리기에도 모프 유닛을 가리킨다. (기본 유닛 0 에는 비교 깊이 텍스처가 묶여 있어 실수 샘플러가 가리키면 WebGL 이 그리기를 거부한다)
		this.writeUniform1i(shaderProgram, "morphTexture", MORPH_TEXTURE_UNIT);
		const targetCount = morph !== null ? morph.targetCount : 0;
		this.writeUniform1i(shaderProgram, "morphTargetCount", targetCount);
		if (targetCount === 0) {
			return;
		}
		this.writeUniform1i(shaderProgram, "morphRowsPerTarget", morph.rowsPerTarget);
		this.writeUniform1i(shaderProgram, "morphTextureWidth", morph.textureWidth);
		this.writeUniform1i(shaderProgram, "morphFirstVertex", morph.firstVertex);
		this.writeUniform1i(shaderProgram, "morphVertexCount", morph.vertexCount);
		// 가중치는 vec4 배열로 올린다. (float 배열은 원소마다 한 칸이라 96 칸, 넷씩 묶으면 24 칸, 엔진 SkinnedModelRenderer 와 같다)
		const morphWeightValues = this.#morphWeightValues;
		const slot = this.readUniformSlot(shaderProgram, "morphWeights[0]");
		let isSame = slot.serial === this.#uniformSerial && slot.values !== null;
		for (let index = 0; index < morphWeightValues.length; ++index) {
			const value = index < targetCount && index < morphWeights.length ? System.Math.fround(morphWeights[index]) : 0;
			morphWeightValues[index] = value;
			if (isSame && slot.values[index] !== value) {
				isSame = false;
			}
		}
		if (!isSame && slot.location !== null) {
			if (slot.values === null) {
				slot.values = new System.Float32Array(morphWeightValues.length);
			}
			slot.values.set(morphWeightValues);
			slot.serial = this.#uniformSerial;
			this.getWebGL2RenderingContext().uniform4fv(slot.location, morphWeightValues);
		}
		this.bindTexture2D(MORPH_TEXTURE_UNIT, morph.texture);
	}

	//==============================================================================
	// 빈 그림자 텍스처 짓기. (1x1 깊이 1, 비교 샘플링)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 1x1 비교 깊이 텍스처.
	 */
	createEmptyShadowTexture() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + SHADOW_TEXTURE_UNIT);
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
	// 렌더러 지우기. (모든 프로그램과 빈 텍스처, 프레임 블록 버퍼와 재질 블록은 Renderer3D 가, 모형과 인스턴스 버퍼와 텍스처는 따로)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (const programSet of this.#programSets.values()) {
			this.deleteProgramSet(programSet);
		}
		this.#programSets.clear();
		for (const entry of this.#meshPrograms.values()) {
			ShaderProgramCache.deletePrograms(entry !== null ? entry.program : null);
		}
		this.#meshPrograms.clear();
		this.#lastMeshProgram = null;
		for (const entry of this.#fakeShadowPrograms.values()) {
			ShaderProgramCache.deletePrograms(entry !== null ? entry.program : null);
		}
		this.#fakeShadowPrograms.clear();
		this.#lastFakeShadowProgram = null;
		if (this.#hairShadowTarget !== null) {
			this.#hairShadowTarget.destroy();
			this.#hairShadowTarget = null;
		}
		this.#programCache.destroy();
		this.#lastProgramKey = null;
		this.clearBlockCache(this.#outlineBlocks);
		if (this.#pointLightList !== null) {
			this.#pointLightList.destroy();
			this.#pointLightList = null;
		}
		for (const holder of this.#meshPointLights.values()) {
			webGL2RenderingContext.deleteBuffer(holder.pointLightBuffer);
		}
		this.#meshPointLights.clear();
		if (this.#environmentBlockBuffer !== null) {
			this.#environmentBlockBuffer.destroy();
			this.#environmentBlockBuffer = null;
		}
		if (this.#skyRenderer !== null) {
			this.#skyRenderer.destroy();
			this.#skyRenderer = null;
		}
		webGL2RenderingContext.deleteTexture(this.#emptyShadowTexture);
		if (this.#shadowDepthSampler !== null) {
			webGL2RenderingContext.deleteSampler(this.#shadowDepthSampler);
			this.#shadowDepthSampler = null;
		}
		webGL2RenderingContext.deleteTexture(this.#whiteTexture);
		for (const slot of this.#batchSlots.concat(this.#shadowBatchSlots)) {
			this.deleteBatchVertexArrays(slot, null);
			webGL2RenderingContext.deleteBuffer(slot.buffer);
		}
		this.#batchSlots.length = 0;
		this.#shadowBatchSlots.length = 0;
		super.destroy();
	}

	//==============================================================================
	// 모형 지우기.
	//==============================================================================
	/**
	 * @param { object | null } mesh - createMesh 의 결과. (null 이면 하지 않는다)
	 */
	deleteMesh(mesh) {
		if (mesh === null) {
			return;
		}
		this.deleteMeshBatches(mesh);
		super.deleteMesh(mesh);
	}

	//==============================================================================
	// 묶음 자리에 지어 둔 모형의 버텍스 어레이 지우기. (스킨 모형의 드로어블처럼 deleteMesh 로 지우지 않는 모형을 놓을 때)
	//==============================================================================
	/**
	 * @param { object } mesh - 모형.
	 * @private
	 */
	deleteMeshBatches(mesh) {
		for (const slot of this.#batchSlots.concat(this.#shadowBatchSlots)) {
			this.deleteBatchVertexArrays(slot, mesh);
		}
		const holder = this.#meshPointLights.get(mesh);
		if (holder !== undefined) {
			this.getWebGL2RenderingContext().deleteBuffer(holder.pointLightBuffer);
			this.#meshPointLights.delete(mesh);
		}
	}

	//==============================================================================
	// 그리기 하나가 절두체 안에 드는지. (isVisible 과 같은데 렌더 원점과 꼴의 worldOffset 으로 옮긴 행렬로 본다, 그리기 줄이 거를 때)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } options - 그리기 꼴. (worldOffset)
	 * @returns { boolean } 절두체 안에 들면 true.
	 * @private
	 */
	isDrawVisible(mesh, modelMatrix, options) {
		const modelElements = this.readShiftedModelElements(modelMatrix.getElements(), options.worldOffset, this.#shiftedModelElements);
		return this.isVisible(mesh, modelElements);
	}

	//==============================================================================
	// 경계 구가 절두체 안에 드는지. (모형 행렬로 옮긴 가운데, 가장 큰 크기를 곱한 반지름)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Float32Array } modelElements - 모형 행렬의 수 16.
	 * @returns { boolean } 절두체 안에 들면 true.
	 */
	isVisible(mesh, modelElements) {
		const center = mesh.boundingCenter;
		const centerX = modelElements[0] * center[0] + modelElements[4] * center[1] + modelElements[8] * center[2] + modelElements[12];
		const centerY = modelElements[1] * center[0] + modelElements[5] * center[1] + modelElements[9] * center[2] + modelElements[13];
		const centerZ = modelElements[2] * center[0] + modelElements[6] * center[1] + modelElements[10] * center[2] + modelElements[14];
		const radius = mesh.boundingRadius * readMaximumScale(modelElements);
		const frustumPlanes = this.getFrustumPlanes();
		for (let planeIndex = 0; planeIndex < frustumPlanes.length; ++planeIndex) {
			const plane = frustumPlanes[planeIndex];
			if (plane[0] * centerX + plane[1] * centerY + plane[2] * centerZ + plane[3] < -radius) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 모형 하나 그리기. (그림자 패스면 깊이만, 화면 밖이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } [options] - 클래스 머리말의 그리기 꼴과 jointMatrices Float32Array, hasOutline (기본 true), isCulled (기본 true)
	 * @example <caption>틴트, 바깥선 색과 굵기, 반투명을 그리기마다 바꾸기</caption>
	 * import { ToonRenderer, MeshBuilder, createRoundedBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createRoundedBoxGeometry(0.8, 0.8, 0.8, 4, 0.1), Matrix4.createIdentity(), "#e0e0e0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1, 0, 0), { tintColor: [1, 0.6, 0.6, 1], outlineColor: [0.4, 0.05, 0.05, 1], outlineWidthScale: 1.5 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0, 0, 0), { tintColor: [1, 0.2, 0.2, 1], tintAmount: 0.7, shadeOffset: 0.2 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1, 0, 0), { alpha: 0.5, softEdge: 1.5, hasOutline: false });
	 * renderer.endFrame();
	 * @example <caption>노멀 맵과 상자 투영 (UV 있는 구에 노멀 맵, UV 없는 팔면체에 상자 투영 무늬)</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, createOctahedronGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const sphereBuilder = new MeshBuilder();
	 * sphereBuilder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#c8b8a0", { hasOutline: true });
	 * const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
	 * const rockBuilder = new MeshBuilder();
	 * rockBuilder.addPart(createOctahedronGeometry(0.7), Matrix4.createIdentity(), "#ffffff", { hasOutline: true });
	 * const rockMesh = renderer.createMesh(rockBuilder.readArrays());
	 * const normalData = new Uint8Array(4 * 4 * 4);
	 * for (let index = 0; index < 16; ++index) {
	 * 	normalData.set(Math.floor(index / 4) % 2 === 0 ? [128, 204, 230, 255] : [128, 52, 230, 255], index * 4);
	 * }
	 * const normalTexture = renderer.createTexture({ width: 4, height: 4, data: normalData }, { isMipmapped: false, isRepeated: true, isColorData: false });
	 * const checkerTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([240, 240, 240, 255, 40, 40, 40, 255, 40, 40, 40, 255, 240, 240, 240, 255]) }, { isMipmapped: false, isRepeated: true, isFiltered: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(sphereMesh, Matrix4.createTranslation(-0.8, 0, 0), { normalTexture: normalTexture, normalScale: 1.5, uvTransform: [0, 0, 6, 6] });
	 * renderer.drawMesh(rockMesh, Matrix4.createTranslation(0.8, 0, 0), { baseColorTexture: checkerTexture, boxProjectionScale: 2, normalTexture: normalTexture });
	 * renderer.endFrame();
	 * renderer.deleteTexture(normalTexture);
	 * renderer.deleteTexture(checkerTexture);
	 * @example <caption>밝기 바닥과 마스크 텍스처 (왼쪽은 그늘을 바닥까지만 어둡게, 오른쪽은 마스크 한 줄이 하이라이트와 림을 끔)</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#d0a080", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setSpecular(0.6, 64, 0, [1, 1, 1]);
	 * renderer.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 1);
	 * const maskData = new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0]);
	 * const maskTexture = renderer.createTexture({ width: 2, height: 2, data: maskData }, { isMipmapped: false, isFiltered: false, isColorData: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-0.8, 0, 0), { minimumBrightness: 0.5 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0.8, 0, 0), { maskTexture: maskTexture, minimumBrightness: 0.3 });
	 * renderer.endFrame();
	 * renderer.deleteTexture(maskTexture);
	 * @example <caption>그늘 경계 옮김과 밝기 천장 (왼쪽은 마스크 A 가 위 절반은 빛 쪽, 아래 절반은 그늘 쪽으로 경계를 옮김, 오른쪽은 센 해에도 확산 몫이 바탕색 x 0.8 을 넘지 않음)</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#d0a080", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setLight([-0.4, -1, -0.3], [2, 1.9, 1.8], [0.3, 0.3, 0.35], [0.1, 0.1, 0.1]);
	 * renderer.setLightIntensityLimited(false);
	 * const gradeData = new Uint8Array([255, 255, 255, 230, 255, 255, 255, 230, 255, 255, 255, 25, 255, 255, 255, 25]);
	 * const gradeTexture = renderer.createTexture({ width: 2, height: 2, data: gradeData }, { isMipmapped: false, isFiltered: false, isColorData: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-0.8, 0, 0), { maskTexture: gradeTexture, shadeGradeStrength: 0.4 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0.8, 0, 0), { maximumBrightness: 0.8 });
	 * renderer.endFrame();
	 * renderer.deleteTexture(gradeTexture);
	 * @example <caption>그늘 색 텍스처, 얼굴 그림자 맵, 머리카락 이방성 하이라이트 (왼쪽부터, 얼굴 맵은 u 가 커질수록 문턱이 커지는 기울기)</caption>
	 * import { ToonRenderer, ToonShadeColorBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.45, 32, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const shadeColorTexture = renderer.createTexture({ width: 1, height: 1, data: new Uint8Array([200, 120, 150, 255]) }, { isMipmapped: false });
	 * const faceShadowData = new Uint8Array(16 * 4);
	 * for (let index = 0; index < 16; ++index) {
	 * 	const threshold = Math.round(index / 15 * 255);
	 * 	faceShadowData.set([threshold, threshold, threshold, 255], index * 4);
	 * }
	 * const faceShadowTexture = renderer.createTexture({ width: 16, height: 1, data: faceShadowData }, { isMipmapped: false, isColorData: false });
	 * renderer.setSunDirection([-0.8, -0.3, -0.5]);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1, 0, 0), { shadeColorTexture: shadeColorTexture, shadeColorBlend: ToonShadeColorBlend.multiply });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { faceShadowTexture: faceShadowTexture, faceForward: [0, 0, 1], faceRight: [1, 0, 0], faceShadowSoftness: 0.04 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1, 0, 0), { hairHighlightStrength: 0.7, hairHighlightExponent: 60, hairHighlightSecondaryStrength: 0.4, hairTangentAxis: "v" });
	 * renderer.endFrame();
	 * renderer.deleteTexture(shadeColorTexture);
	 * renderer.deleteTexture(faceShadowTexture);
	 * @example <caption>해 방향 덮기와 꼭짓점 그늘 (왼쪽은 모형을 돌려도 모형의 왼쪽 위가 밝음, 가운데는 카메라 왼쪽 위에서 비춤, 오른쪽은 무늬 칸 x 로 문턱을 옮기고 y 로 확산을 줄임)</caption>
	 * import { ToonRenderer, ToonSunDirectionSpace, ToonSunDirectionBlend, ToonVertexDetailChannel, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.45, 32, 16), Matrix4.createIdentity(), "#f0d8c8", { hasOutline: true, detail: [0.7, 0.5, 0, 0] });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * const turned = Matrix4.createTranslation(-1, 0, 0);
	 * turned.multiply(Matrix4.createRotationY(1.2));
	 * renderer.drawMesh(mesh, turned, { sunDirectionOverride: [1, -1, -0.5], sunDirectionSpace: ToonSunDirectionSpace.object });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { sunDirectionOverride: [1, -1, -1], sunDirectionSpace: ToonSunDirectionSpace.view, sunDirectionBlend: ToonSunDirectionBlend.replace });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1, 0, 0), { vertexShadeOffsetChannel: ToonVertexDetailChannel.x, vertexShadeOffsetScale: 0.5, vertexDiffuseChannel: ToonVertexDetailChannel.y, vertexDiffuseStrength: 1 });
	 * renderer.endFrame();
	 * renderer.deleteMesh(mesh);
	 * @example <caption>LOD 교차 페이드 (나가는 공은 0.4, 들어오는 상자는 -0.4 로 같은 자리를 엇갈린 디더로 나눠 그린다)</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const sphereBuilder = new MeshBuilder();
	 * sphereBuilder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#d0a080", { hasOutline: true });
	 * const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
	 * const boxBuilder = new MeshBuilder();
	 * boxBuilder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#d0a080", { hasOutline: true });
	 * const boxMesh = renderer.createMesh(boxBuilder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(sphereMesh, Matrix4.createIdentity(), { lodFade: 0.4 });
	 * renderer.drawMesh(boxMesh, Matrix4.createIdentity(), { lodFade: -0.4 });
	 * renderer.endFrame();
	 * renderer.deleteMesh(sphereMesh);
	 * renderer.deleteMesh(boxMesh);
	 * @example <caption>매트캡 꼴과 전용 노멀 맵 (왼쪽은 흐림, 배, 돌림, 기울임 고정, 오른쪽은 매트캡만 줄무늬 노멀로 읽음)</caption>
	 * import { ToonRenderer, ToonMatcapBlend, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#808080", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const matcapData = new Uint8Array(8 * 8 * 4);
	 * for (let index = 0; index < 64; ++index) {
	 * 	const value = (index % 8) < 4 ? 240 : 60;
	 * 	matcapData.set([value, value, value, 255], index * 4);
	 * }
	 * const matcapTexture = renderer.createTexture({ width: 8, height: 8, data: matcapData }, { isMipmapped: true });
	 * const stripeTexture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([200, 128, 220, 255, 56, 128, 220, 255]) }, { isMipmapped: false, isRepeated: true, isColorData: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-0.8, 0, 0), { matcapTexture: matcapTexture, matcapBlend: ToonMatcapBlend.add, matcapBlur: 1.5, matcapUvScale: 1.2, matcapUvRotation: 0.5, isMatcapRollStabilized: true });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0.8, 0, 0), { matcapTexture: matcapTexture, matcapNormalTexture: stripeTexture, matcapNormalScale: 1, matcapNormalUvTransform: [0, 0, 8, 1] });
	 * renderer.endFrame();
	 * renderer.deleteTexture(matcapTexture);
	 * renderer.deleteTexture(stripeTexture);
	 * renderer.deleteMesh(mesh);
	 * @example <caption>해칭, 눈 시차, 빛남 애니메이션 (왼쪽은 그늘 쪽 해칭 무늬, 가운데는 시선을 따라 옮겨지는 눈동자, 오른쪽은 흐르고 색이 바뀌는 빛남)</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 32, 16), Matrix4.createIdentity(), "#c0c0c0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const hatchingData = new Uint8Array(4 * 4 * 4);
	 * for (let index = 0; index < 16; ++index) {
	 * 	const isLine = index % 4 === 0;
	 * 	hatchingData.set(isLine ? [160, 96, 48, 0] : [255, 220, 180, 120], index * 4);
	 * }
	 * const hatchingTexture = renderer.createTexture({ width: 4, height: 4, data: hatchingData }, { isMipmapped: false, isRepeated: true, isColorData: false });
	 * const irisTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([40, 90, 200, 255, 230, 230, 240, 255, 230, 230, 240, 255, 40, 90, 200, 255]) }, { isMipmapped: false, isRepeated: true });
	 * const glowTexture = renderer.createTexture({ width: 4, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]) }, { isMipmapped: false, isRepeated: true });
	 * renderer.setFrameTime(1.25);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1.1, 0, 0), { hatchingTexture: hatchingTexture, hatchingScale: 8, hatchingStrength: 0.8 });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { baseColorTexture: irisTexture, uvTransform: [0, 0, 8, 4], parallaxScale: 0.1, parallaxOffset: 0.5 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1.1, 0, 0), { emissiveColor: [1, 0.6, 0.2], emissiveTexture: glowTexture, emissionScroll: [0.25, 0], emissionColorShift: [0.2, 0.6, 1], emissionColorShiftSpeed: 3, emissionViewShift: [1, 0.2, 0.2], emissionViewShiftAmount: 0.5 });
	 * renderer.endFrame();
	 * renderer.deleteTexture(hatchingTexture);
	 * renderer.deleteTexture(irisTexture);
	 * renderer.deleteTexture(glowTexture);
	 * renderer.deleteMesh(mesh);
	 * @example <caption>디졸브 셋 (왼쪽은 모형 자리로 아래부터, 가운데는 UV 와 잡음, 오른쪽은 컨트롤 텍스처 A)</caption>
	 * import { ToonRenderer, ToonDissolveMode, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 32, 16), Matrix4.createIdentity(), "#80a0d0", { outlineWidth: 0.02 });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const maskPixels = new Uint8Array(16 * 16 * 4);
	 * for (let index = 0; index < 16 * 16; ++index) {
	 * 	maskPixels[index * 4 + 3] = (index % 16) * 17;
	 * }
	 * const controlTexture = renderer.createTexture({ width: 16, height: 16, data: maskPixels }, { isMipmapped: false, isRepeated: true, isColorData: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1.1, 0, 0), { dissolveMode: ToonDissolveMode.position, dissolveAmount: 0.4, dissolveOrigin: [0, -0.5, 0], dissolveColor: [1, 0.6, 0.2], dissolveEmission: 2 });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { dissolveMode: ToonDissolveMode.uv, dissolveAmount: 0.5, dissolveNoiseStrength: 0.6, dissolveNoiseScale: 12 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1.1, 0, 0), { dissolveMode: ToonDissolveMode.mask, dissolveAmount: 0.5, controlTexture: controlTexture, dissolveEdgeWidth: 0.1 });
	 * renderer.endFrame();
	 * renderer.deleteTexture(controlTexture);
	 * renderer.deleteMesh(mesh);
	 * @example <caption>눈썹을 머리카락 위에 그리기 (눈썹이 스텐실에 1 을 남기고, 앞에 있는 머리카락이 1 인 자리를 피한다)</caption>
	 * import { ToonRenderer, ToonDrawQueue, StencilState, StencilOperation, CompareFunction, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2", { stencil: true }));
	 * const createPart = (geometry, color) => {
	 * 	const builder = new MeshBuilder();
	 * 	builder.addPart(geometry, Matrix4.createIdentity(), color);
	 * 	return renderer.createMesh(builder.readArrays());
	 * };
	 * const faceMesh = createPart(createSphereGeometry(1, 32, 20), "#f0c8a0");
	 * const browMesh = createPart(createBoxGeometry(0.5, 0.08, 0.1), "#503020");
	 * const hairMesh = createPart(createBoxGeometry(1.6, 0.8, 0.1), "#a06030");
	 * const queue = new ToonDrawQueue();
	 * queue.addMesh(faceMesh, Matrix4.createIdentity());
	 * queue.addMesh(browMesh, Matrix4.createTranslation(0, 0.35, 1), { renderQueue: 2010, stencilState: new StencilState({ reference: 1, passOperation: StencilOperation.replace }) });
	 * queue.addMesh(hairMesh, Matrix4.createTranslation(0, 0.6, 1.2), { renderQueue: 2020, stencilState: new StencilState({ reference: 1, compare: CompareFunction.notEqual }) });
	 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * @example <caption>바깥선 넷 (왼쪽은 아래쪽 점을 깊이로 밀어 안쪽 선을 묻음, 가운데는 굵기 텍스처로 위쪽만 선, 오른쪽은 바탕색 섞기와 색 텍스처)</caption>
	 * import { ToonRenderer, ToonOutlineBaseColorMode, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const sphere = createSphereGeometry(0.5, 32, 16);
	 * const depthOffsets = [];
	 * for (let pointIndex = 1; pointIndex < sphere.positions.length; pointIndex += 3) {
	 * 	depthOffsets.push(sphere.positions[pointIndex] < 0 ? 0.2 : 0);
	 * }
	 * const builder = new MeshBuilder();
	 * builder.addPart(sphere, Matrix4.createIdentity(), "#d08060", { outlineWidth: 0.03, outlineDepthOffsets: depthOffsets });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const widthTexture = renderer.createTexture({ width: 1, height: 2, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) }, { isMipmapped: false, isColorData: false });
	 * const colorTexture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 80, 80, 255, 80, 80, 255, 255]) }, { isMipmapped: false, isRepeated: true });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-1.1, 0, 0), { outlineVertexDepthScale: 1 });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { outlineVertexDepthScale: 0, outlineWidthTexture: widthTexture });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(1.1, 0, 0), { outlineVertexDepthScale: 0, outlineBaseColorBlend: 1, outlineBaseColorMode: ToonOutlineBaseColorMode.replace, outlineBaseColorScale: 0.42, outlineColorTexture: colorTexture });
	 * renderer.endFrame();
	 * renderer.deleteTexture(widthTexture);
	 * renderer.deleteTexture(colorTexture);
	 * renderer.deleteMesh(mesh);
	 */
	drawMesh(mesh, modelMatrix, options = EMPTY_OPTIONS) {
		if (mesh === null) {
			return;
		}
		const modelElements = this.readShiftedModelElements(modelMatrix.getElements(), options.worldOffset, this.#shiftedModelElements);
		const isCulled = options.isCulled !== false;
		if (isCulled && !this.isVisible(mesh, modelElements)) {
			this.getFrameStatistics().culledObjectCount += 1;
			return;
		}
		this.getFrameStatistics().drawnObjectCount += 1;
		this.#drawBoundsKind = DRAW_BOUNDS_MODEL;
		this.drawWithCount(mesh, modelElements, 0, options, null);
	}

	//==============================================================================
	// 인스턴스 여럿으로 그릴 수 있는 모형인지. (스킨 모형의 드로어블(SkinnedModel.getDrawableMesh)은 못 한다, 처음 한 번 알린다)
	//==============================================================================
	/**
	 * @param { object } mesh - 모형.
	 * @returns { boolean } 그릴 수 있으면 true.
	 * @private
	 */
	isInstancingMesh(mesh) {
		if (mesh.vertexBuffer !== null) {
			return true;
		}
		if (!this.#isInstancingReported) {
			this.#isInstancingReported = true;
			System.console.error("ToonRenderer: 스킨 모형의 드로어블은 인스턴스 여럿으로 그릴 수 없어 건너뜁니다. (하나씩 drawMesh, drawSkinnedModel 로 그립니다)");
		}
		return false;
	}

	//==============================================================================
	// 스킨 모형 하나 그리기. (드로어블마다 재질 하나, 뼈대와 모프는 모형의 지금 자세, 그림자 패스면 깊이만, 유니티 SkinnedMeshRenderer 처럼)
	// - 재질: 꼴의 material 을 주면 그것(LitMaterial, UnlitMaterial, ToonMaterial), 주지 않으면 드로어블의 재질(모형 파일의 LitMaterial, SkinnedModel.setMaterial 과 getMaterial 로 바꾼 것)이다.
	//   툰으로 그리려면 ToonMaterial 을 준다. (조각이 없는 것도 된다) 툰의 텍스처는 꼴의 baseColorTexture 같은 칸에 이 렌더러의 createTexture 로 지은 것을 준다.
	// - 꼴(options)은 모형 전체에 건다. 드로어블마다 다르게 할 것은 drawableOptionsList 에 { drawable, options } 로 준다. options 가 준 칸만 모형 전체의 꼴을 덮는다.
	//   drawable 은 드로어블 번호나 이름이다. 이름은 재질 이름(materialName)이나 메시 노드의 이름이고 같은 이름이 여럿이면 모두에 걸린다. 한 드로어블에 여럿이 맞으면 목록의 뒤 것이다.
	// - 드로어블의 차례는 그리기 차례 값(꼴의 renderQueue, 재질의 getRenderQueue, 정하지 않았으면 불투명 2000, 알파 시험 2450, 비치는 것 3000)이고 같으면 모형의 차례다.
	//   비치는 드로어블의 깊이 쓰기는 부르는 쪽이 정한다. 그림자 패스에서는 비치는 드로어블과 그림자를 드리우지 않는 재질(getCastsShadow)을 건너뛴다.
	//   다른 모형과 함께 차례를 맞추고 화면 공간 바깥선과 후처리까지 받으려면 DrawQueue3D.addSkinnedModel 로 담는다.
	// - 화면 밖 거르기와 점광 고르기는 드로어블마다 지금 자세의 경계 구로, 프로브는 모형 전체의 경계 구 가운데(꼴의 probeAnchor 를 주면 그 자리)로 한다. 그리기 전에 SkinnedModel.update 나 applyPose 로 자세를 셈한다.
	//==============================================================================
	/**
	 * @param { SkinnedModel } skinnedModel - 그릴 모형.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } [options] - 모형 전체에 거는 drawMesh 의 꼴. (jointMatrices 와 morphWeights 는 모형의 것이라 읽지 않는다)
	 * @param { Array<{ drawable: (number | string), options: object }> } [drawableOptionsList] - 드로어블마다의 꼴. (기본 없음)
	 * @example <caption>모형 파일의 재질 그대로, 붉은 틴트로, 한 드로어블만 빛을 받지 않는 재질로</caption>
	 * import { ToonRenderer, SkinnedModel, UnlitMaterial, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const skinnedModel = await SkinnedModel.loadFromUrl(webGL2RenderingContext, "examples/ancientmountain/assets/fox.glb");
	 * skinnedModel.playAnimation("Walk", 0);
	 * skinnedModel.update(0.2);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(150, 100, 250), Vector3.create(0, 40, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 1, 1000));
	 * renderer.drawSkinnedModel(skinnedModel, Matrix4.createIdentity());
	 * renderer.drawSkinnedModel(skinnedModel, Matrix4.createTranslation(80, 0, 0), { tintColor: [1, 0.5, 0.5, 1] });
	 * renderer.drawSkinnedModel(skinnedModel, Matrix4.createTranslation(-80, 0, 0), {}, [{ drawable: 0, options: { material: new UnlitMaterial({ baseColorFactor: [1, 0.4, 0.1] }) } }]);
	 * const statistics = renderer.getFrameStatistics();
	 * renderer.endFrame();
	 * if (statistics.drawnObjectCount !== 3) {
	 * 	throw new Error("unexpected draw count " + statistics.drawnObjectCount);
	 * }
	 */
	drawSkinnedModel(skinnedModel, modelMatrix, options = EMPTY_OPTIONS, drawableOptionsList = EMPTY_DRAWABLE_OPTIONS_LIST) {
		const drawableList = skinnedModel.getDrawableList();
		const skinList = skinnedModel.getSkinList();
		const nodeList = skinnedModel.getNodeList();
		const drawList = this.#skinnedDrawList;
		let drawCount = 0;
		for (let drawableIndex = 0; drawableIndex < drawableList.length; ++drawableIndex) {
			const drawable = drawableList[drawableIndex];
			const mesh = drawable.mesh;
			// 꼴 객체는 드로어블마다 하나를 다시 쓴다. (값이 앞과 같으면 푼 칸과 재질 블록도 그대로 쓴다)
			let drawOptions = this.#skinnedOptionsTable.get(mesh);
			if (drawOptions === undefined) {
				drawOptions = {};
				this.#skinnedOptionsTable.set(mesh, drawOptions);
			}
			writeSkinnedDrawOptions(drawOptions, options, findDrawableOptions(drawableOptionsList, nodeList, drawable, drawableIndex), drawable, skinList[drawable.skinIndex].jointMatrixArray);
			const state = this.readDrawEntry(drawOptions).state;
			const material = state[DRAW_STATE_MATERIAL];
			const isTransparent = state[DRAW_STATE_IS_TRANSPARENT];
			if (this.isShadowPass() && (isTransparent || !material.getCastsShadow())) {
				continue;
			}
			// 그리기 차례 값이 작은 것부터, 같으면 모형의 차례로 끼워 넣는다. (드로어블은 몇 개다)
			const renderQueue = readItemRenderQueue(state[DRAW_STATE_RENDER_QUEUE], material, isTransparent, state[DRAW_STATE_ALPHA_CUTOFF] > 0 || state[DRAW_STATE_DISSOLVE_AMOUNT] > 0, state[DRAW_STATE_IS_FAKE_SHADOW]);
			if (drawList.length <= drawCount) {
				drawList.push({ mesh: null, options: null, renderQueue: 0 });
			}
			const draw = drawList[drawCount];
			let position = drawCount;
			while (position > 0 && drawList[position - 1].renderQueue > renderQueue) {
				drawList[position] = drawList[position - 1];
				position -= 1;
			}
			draw.mesh = mesh;
			draw.options = drawOptions;
			draw.renderQueue = renderQueue;
			drawList[position] = draw;
			drawCount += 1;
		}
		for (let drawIndex = 0; drawIndex < drawCount; ++drawIndex) {
			const draw = drawList[drawIndex];
			this.drawMesh(draw.mesh, modelMatrix, draw.options);
			draw.mesh = null; // 그린 모형을 쥐지 않게.
			draw.options = null;
		}
	}

	//==============================================================================
	// 같은 모형 여럿을 한 번에 그리기. (GPU 인스턴싱, 화면 밖 인스턴스는 걸러 남은 것만 올린다, 뼈대 모형은 같은 자세)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Array<object> } instances - { modelMatrix: Matrix4, tintColor: [r, g, b, a], emissiveColor: [r, g, b], emissiveIntensity: number, worldOffset: [x, y, z] } 의 배열.
	 * worldOffset 은 그 인스턴스의 64 비트 월드 옮김이다. (없으면 options.worldOffset)
	 * 틴트는 곱하는 sRGB 와 알파(기본 1), emissiveColor 는 그 인스턴스에 더하는 빛남 sRGB(기본 없음, 명암과 무늬 위에 더해 그 인스턴스만 밝힘), emissiveIntensity 는 빛남의 선형 배(기본 1).
	 * 모형 행렬은 아핀으로 읽는다. (TOON_INSTANCE_FLOAT_COUNT 머리말)
	 * @param { object } [options] - drawMesh 와 같다. (모든 인스턴스에 같게 건다)
	 * @example <caption>같은 바위 스무 개를 인스턴스마다 다른 틴트로</caption>
	 * import { ToonRenderer, MeshBuilder, createOctahedronGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createOctahedronGeometry(0.3), Matrix4.createIdentity(), "#909098", { hasOutline: true });
	 * const rockMesh = renderer.createMesh(builder.readArrays());
	 * const instances = [];
	 * for (let index = 0; index < 20; ++index) {
	 * 	const shade = 0.7 + (index % 4) * 0.1;
	 * 	instances.push({ modelMatrix: Matrix4.createTranslation(index % 5 - 2, 0, Math.floor(index / 5) - 2), tintColor: [shade, shade, shade, 1] });
	 * }
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 4, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMeshInstanced(rockMesh, instances, { specularScale: 0 });
	 * renderer.endFrame();
	 * @example <caption>인스턴스 하나만 빛남을 더해 밝히기</caption>
	 * import { ToonRenderer, MeshBuilder, createOctahedronGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createOctahedronGeometry(0.3), Matrix4.createIdentity(), "#909098", { hasOutline: true });
	 * const rockMesh = renderer.createMesh(builder.readArrays());
	 * const instances = [0, 1, 2].map((index) => ({ modelMatrix: Matrix4.createTranslation(index - 1, 0, 0) }));
	 * instances[1].emissiveColor = [1, 0.85, 0.3];
	 * instances[1].emissiveIntensity = 0.35;
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMeshInstanced(rockMesh, instances);
	 * renderer.endFrame();
	 */
	drawMeshInstanced(mesh, instances, options = EMPTY_OPTIONS) {
		if (mesh === null || !this.isInstancingMesh(mesh)) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const isCulled = options.isCulled !== false;
		if (this.#instanceData.length < instances.length * TOON_INSTANCE_FLOAT_COUNT) {
			this.#instanceData = new System.Float32Array(instances.length * TOON_INSTANCE_FLOAT_COUNT);
		}
		const instanceData = this.#instanceData;
		let instanceCount = 0;
		const sharedWorldOffset = options.worldOffset;
		const shiftedElements = this.#shiftedModelElements;
		for (const instance of instances) {
			const worldOffset = instance.worldOffset !== undefined && instance.worldOffset !== null ? instance.worldOffset : sharedWorldOffset;
			const modelElements = this.readShiftedModelElements(instance.modelMatrix.getElements(), worldOffset, shiftedElements);
			if (isCulled && !this.isVisible(mesh, modelElements)) {
				this.getFrameStatistics().culledObjectCount += 1;
				continue;
			}
			const offset = instanceCount * TOON_INSTANCE_FLOAT_COUNT;
			instanceData.set(modelElements, offset);
			const emissiveColor = instance.emissiveColor !== undefined ? instance.emissiveColor : null;
			instanceData[offset + 3] = emissiveColor !== null ? emissiveColor[0] : 0;
			instanceData[offset + 7] = emissiveColor !== null ? emissiveColor[1] : 0;
			instanceData[offset + 11] = emissiveColor !== null ? emissiveColor[2] : 0;
			instanceData[offset + 15] = emissiveColor !== null && instance.emissiveIntensity !== undefined ? instance.emissiveIntensity : 1;
			const tintColor = instance.tintColor !== undefined ? instance.tintColor : [1, 1, 1, 1];
			instanceData[offset + 16] = tintColor[0];
			instanceData[offset + 17] = tintColor[1];
			instanceData[offset + 18] = tintColor[2];
			instanceData[offset + 19] = tintColor[3];
			instanceCount += 1;
		}
		this.getFrameStatistics().drawnObjectCount += instanceCount;
		if (instanceCount === 0) {
			return;
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.instanceBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, instanceData.subarray(0, instanceCount * TOON_INSTANCE_FLOAT_COUNT), webGL2RenderingContext.DYNAMIC_DRAW);
		// 감기는 첫 인스턴스의 행렬로 가린다. (options.isMirrored 를 주면 그것)
		const mirrorElements = instanceData.subarray(0, 16);
		this.#drawBoundsKind = DRAW_BOUNDS_INSTANCE_DATA;
		this.drawWithCount(mesh, mirrorElements, instanceCount, options, null);
	}

	//==============================================================================
	// 영구 인스턴스 버퍼로 그리기. (버퍼 전체의 경계로 통째 거른다, instanceCount 개, 꼴에 행렬이 없으면 정점 조각이 자리를 정하고 거르지 않는다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
	 * @param { number } instanceCount - 그릴 인스턴스 수. (버퍼에 든 수를 넘으면 자른다)
	 * @param { object } [options] - drawMesh 와 같다. (material 의 정점 조각이 사용자 어트리뷰트를 읽는다, isCulled 가 false 면 거르지 않는다)
	 * @example <caption>자리만 담은 영구 버퍼로 풀숲 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createCylinderGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createCylinderGeometry(0.02, 0.15, 0.6, 6), Matrix4.createTranslation(0, 0.3, 0), "#60a050", { hasOutline: true });
	 * const grassMesh = renderer.createMesh(builder.readArrays());
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceOffset", size: 3 }]);
	 * const material = renderer.createMaterial({ name: "grass", vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.modelMatrix[3].xyz += instanceOffset; }" });
	 * const data = new Float32Array(3 * 50);
	 * for (let index = 0; index < 50; ++index) {
	 * 	data.set([(index % 10) * 0.4 - 2, 0, Math.floor(index / 10) * 0.4 - 1], index * 3);
	 * }
	 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 3, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMeshInstanceBuffer(grassMesh, instanceBuffer, 50, { material: material });
	 * renderer.endFrame();
	 * renderer.deleteInstanceBuffer(instanceBuffer);
	 */
	drawMeshInstanceBuffer(mesh, instanceBuffer, instanceCount, options = EMPTY_OPTIONS) {
		if (mesh === null || instanceCount <= 0 || !this.isInstancingMesh(mesh)) {
			return;
		}
		const maximumCount = System.Math.floor(instanceBuffer.floatCount / System.Math.max(1, instanceBuffer.layout.getFloatCount()));
		const count = System.Math.min(instanceCount, maximumCount);
		if (count <= 0) {
			return;
		}
		// 버퍼 전체의 월드 옮김. (카메라 상대 패스의 렌더 원점 빼기와 worldOffset, 꼴에 행렬이 있으면 instanceOrigin 으로, 없으면 모형 행렬로)
		const modelElements = this.readShiftedModelElements(IDENTITY_ELEMENTS, options.worldOffset, this.#shiftedModelElements);
		const instanceBufferShift = this.#instanceBufferShift;
		instanceBufferShift[0] = modelElements[12];
		instanceBufferShift[1] = modelElements[13];
		instanceBufferShift[2] = modelElements[14];
		const worldOffset = options.worldOffset;
		for (let axis = 0; axis < 3; ++axis) {
			this.#instanceBufferOffset[axis] = worldOffset !== undefined && worldOffset !== null ? worldOffset[axis] : 0;
		}
		const hasInstanceBufferShift = modelElements !== IDENTITY_ELEMENTS;
		if (options.isCulled !== false && writeInstanceBufferSphere(INSTANCE_BUFFER_SPHERE, mesh, instanceBuffer)) {
			if (hasInstanceBufferShift) {
				INSTANCE_BUFFER_SPHERE[0] += instanceBufferShift[0];
				INSTANCE_BUFFER_SPHERE[1] += instanceBufferShift[1];
				INSTANCE_BUFFER_SPHERE[2] += instanceBufferShift[2];
			}
			if (!isSphereInFrustum(this.getFrustumPlanes(), INSTANCE_BUFFER_SPHERE)) {
				this.getFrameStatistics().culledObjectCount += count;
				return;
			}
		}
		this.getFrameStatistics().drawnObjectCount += count;
		this.#drawBoundsKind = DRAW_BOUNDS_INSTANCE_BUFFER;
		this.#hasInstanceBufferShift = hasInstanceBufferShift;
		try {
			this.drawWithCount(mesh, modelElements, count, options, instanceBuffer);
		}
		finally {
			this.#hasInstanceBufferShift = false;
		}
	}

	//==============================================================================
	// 모형 하나의 바깥선만 그리기. (거르지도 세지도 않는다, 껍데기가 없거나 hasOutline 이 false 면 그리지 않는다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } [options] - drawMesh 와 같다.
	 */
	drawMeshOutline(mesh, modelMatrix, options = EMPTY_OPTIONS) {
		if (mesh === null || mesh.outlineVertexArray === null || options.hasOutline === false || options.isFakeShadow === true || this.isShadowPass()) {
			return;
		}
		const modelElements = this.readShiftedModelElements(modelMatrix.getElements(), options.worldOffset, this.#shiftedModelElements);
		this.drawWithCount(mesh, modelElements, 0, options, null, DRAW_PART_OUTLINE);
	}

	//==============================================================================
	// 모형 하나의 가짜 그림자 그리기. (꼴의 isFakeShadow 를 주지 않아도 그린다, 그림자 패스에서는 그리지 않는다)
	// - 그리기 줄에 담을 때는 꼴에 isFakeShadow: true 를 준다. 꼴과 셈은 클래스 머리말의 isFakeShadow 줄에 있다.
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과. (그림자를 드리울 모형, 흔히 머리카락)
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } [options] - drawMesh 와 같다. fakeShadowColor, fakeShadowOffset, fakeShadowDirection 과 stencilState, depthCompare 를 본다.
	 * @example <caption>머리카락이 얼굴에 드리우는 그림자 (얼굴이 51, 머리카락이 0 을 남기고 51 인 자리에만 곱한다)</caption>
	 * import { ToonRenderer, ToonDrawQueue, StencilState, StencilOperation, CompareFunction, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2", { stencil: true }));
	 * const createPart = (geometry, color) => {
	 * 	const builder = new MeshBuilder();
	 * 	builder.addPart(geometry, Matrix4.createIdentity(), color);
	 * 	return renderer.createMesh(builder.readArrays());
	 * };
	 * const faceMesh = createPart(createSphereGeometry(1, 32, 20), "#f0c8a0");
	 * const hairMesh = createPart(createBoxGeometry(1.6, 0.6, 0.1), "#a06030");
	 * const hairMatrix = Matrix4.createTranslation(0, 0.6, 1.1);
	 * renderer.setSunDirection([0.3, -1, -0.4]);
	 * const queue = new ToonDrawQueue();
	 * queue.addMesh(faceMesh, Matrix4.createIdentity(), { stencilState: new StencilState({ reference: 51, passOperation: StencilOperation.replace }) });
	 * queue.addMesh(hairMesh, hairMatrix, { renderQueue: 2010, stencilState: new StencilState({ reference: 0, passOperation: StencilOperation.replace }) });
	 * queue.addMesh(hairMesh, hairMatrix, { isFakeShadow: true, fakeShadowOffset: 0.12, fakeShadowColor: [0.85, 0.65, 0.65], stencilState: new StencilState({ reference: 51, compare: CompareFunction.equal }) });
	 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * @example <caption>앞머리 너머로 눈 비치기 (머리카락이 2 를 남기고, 눈을 한 번 더 가려진 자리에만 반투명으로 그린다)</caption>
	 * import { ToonRenderer, ToonDrawQueue, StencilState, StencilOperation, CompareFunction, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2", { stencil: true }));
	 * const createPart = (geometry, color) => {
	 * 	const builder = new MeshBuilder();
	 * 	builder.addPart(geometry, Matrix4.createIdentity(), color);
	 * 	return renderer.createMesh(builder.readArrays());
	 * };
	 * const faceMesh = createPart(createSphereGeometry(1, 32, 20), "#f0c8a0");
	 * const eyeMesh = createPart(createBoxGeometry(0.3, 0.3, 0.1), "#3050c0");
	 * const hairMesh = createPart(createBoxGeometry(1.6, 0.6, 0.1), "#a06030");
	 * const eyeMatrix = Matrix4.createTranslation(0.3, 0.25, 1);
	 * const queue = new ToonDrawQueue();
	 * queue.addMesh(faceMesh, Matrix4.createIdentity());
	 * queue.addMesh(eyeMesh, eyeMatrix);
	 * queue.addMesh(hairMesh, Matrix4.createTranslation(0, 0.5, 1.2), { stencilState: new StencilState({ reference: 2, passOperation: StencilOperation.replace }) });
	 * queue.addMesh(eyeMesh, eyeMatrix, { alpha: 0.4, hasOutline: false, depthCompare: CompareFunction.greater, stencilState: new StencilState({ reference: 2, compare: CompareFunction.equal }) });
	 * queue.drawWithMatrices(renderer, Matrix4.createLookAt(Vector3.create(0, 0, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 */
	drawMeshFakeShadow(mesh, modelMatrix, options = EMPTY_OPTIONS) {
		if (mesh === null || this.isShadowPass()) {
			return;
		}
		const modelElements = this.readShiftedModelElements(modelMatrix.getElements(), options.worldOffset, this.#shiftedModelElements);
		if (options.isCulled !== false && !this.isVisible(mesh, modelElements)) {
			this.getFrameStatistics().culledObjectCount += 1;
			return;
		}
		this.getFrameStatistics().drawnObjectCount += 1;
		this.#drawBoundsKind = DRAW_BOUNDS_MODEL;
		this.drawWithCount(mesh, modelElements, 0, options, null, DRAW_PART_FAKE_SHADOW);
	}

	//==============================================================================
	// 모형 하나의 몸만 그리기. (바깥선 껍데기 없이, 거르지 않고 그린 수만 센다, 그리기 줄이 거른 뒤 부른다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Matrix4 } modelMatrix - 모형 행렬.
	 * @param { object } [options] - drawMesh 와 같다.
	 * @private
	 */
	drawMeshBody(mesh, modelMatrix, options = EMPTY_OPTIONS) {
		if (mesh === null) {
			return;
		}
		this.getFrameStatistics().drawnObjectCount += 1;
		this.#drawBoundsKind = DRAW_BOUNDS_MODEL;
		const modelElements = this.readShiftedModelElements(modelMatrix.getElements(), options.worldOffset, this.#shiftedModelElements);
		this.drawWithCount(mesh, modelElements, 0, options, null, DRAW_PART_BODY);
	}

	//==============================================================================
	// 같은 모형과 꼴의 여럿을 인스턴스 그리기 한 번으로. (그리기 줄의 자동 인스턴싱, 유니티 GPU 인스턴싱과 언리얼 auto-instancing 꼴, 거른 뒤 부른다)
	// - 행렬을 묶음 자리의 인스턴스 버퍼에 담고 drawElementsInstanced 하나로 그린다. 틴트는 1, 빛남은 0 이라 그리기마다 그린 것과 화면이 같다.
	//   (instanced 1 은 보통 그리기와 같은 프로그램의 같은 셈이고 모형 행렬만 어트리뷰트에서 읽는다, 행렬은 아핀)
	// - 묶음 자리(slot)는 그리기 줄이 프레임마다 같은 차례로 준다. 자리의 값이 앞과 같으면 다시 올리지 않는다. (몸과 바깥선 껍데기가 같은 자리, 움직이지 않는 것은 올림 없음)
	// - 감기는 첫 행렬로 가린다. (그리기 줄이 감기가 같은 것만 묶는다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { Array<Matrix4> } modelMatrixList - 모형 행렬 목록.
	 * @param { number } start - 목록에서 그릴 첫 자리.
	 * @param { number } count - 그릴 수.
	 * @param { object } options - 모두에 같은 그리기 꼴. (isSameBatchState 로 견준 것)
	 * @param { number } parts - 그릴 것. (1 바깥선 껍데기, 2 몸, 3 둘 다, 그림자 패스면 깊이)
	 * @param { number } slotIndex - 묶음 자리 번호. (그림자 패스는 따로 센다)
	 * @private
	 */
	drawMeshBatch(mesh, modelMatrixList, start, count, options, parts, slotIndex) {
		if (mesh === null || count <= 0) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const floatCount = count * TOON_INSTANCE_FLOAT_COUNT;
		if (this.#instanceData.length < floatCount) {
			this.#instanceData = new System.Float32Array(floatCount);
		}
		const instanceData = this.#instanceData;
		const worldOffset = options.worldOffset;
		const shiftedElements = this.#shiftedModelElements;
		for (let index = 0; index < count; ++index) {
			const offset = index * TOON_INSTANCE_FLOAT_COUNT;
			const modelElements = this.readShiftedModelElements(modelMatrixList[start + index].getElements(), worldOffset, shiftedElements);
			instanceData.set(modelElements, offset);
			instanceData[offset + 3] = 0;
			instanceData[offset + 7] = 0;
			instanceData[offset + 11] = 0;
			instanceData[offset + 15] = 1;
			instanceData[offset + 16] = 1;
			instanceData[offset + 17] = 1;
			instanceData[offset + 18] = 1;
			instanceData[offset + 19] = 1;
		}
		if ((parts & DRAW_PART_BODY) !== 0) {
			this.getFrameStatistics().drawnObjectCount += count;
		}
		const slots = this.isShadowPass() ? this.#shadowBatchSlots : this.#batchSlots;
		let slot = slots[slotIndex];
		if (slot === undefined) {
			slot = { buffer: webGL2RenderingContext.createBuffer(), values: new System.Float32Array(0), count: 0, serial: 0, vertexArrays: new Map() };
			slots[slotIndex] = slot;
		}
		let isSame = slot.count === count;
		if (isSame) {
			const values = slot.values;
			for (let index = 0; index < floatCount; ++index) {
				if (!isSameNumber(values[index], instanceData[index])) {
					isSame = false;
					break;
				}
			}
		}
		if (!isSame) {
			if (slot.values.length < floatCount) {
				slot.values = new System.Float32Array(floatCount);
			}
			const values = slot.values;
			for (let index = 0; index < floatCount; ++index) {
				values[index] = instanceData[index];
			}
			slot.count = count;
			slot.serial += 1;
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, slot.buffer);
			// WebGL2 의 bufferData(대상, 자료, 쓰임, 시작, 수) 로 앞의 floatCount 만 올린다. (subarray 를 짓지 않는다)
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, instanceData, webGL2RenderingContext.DYNAMIC_DRAW, 0, floatCount);
		}
		if (mesh.vertexBuffer === null) {
			mesh.reserveInstances(webGL2RenderingContext, count);
		}
		let vertexArrays = slot.vertexArrays.get(mesh);
		if (vertexArrays === undefined) {
			if (slot.vertexArrays.size >= BATCH_SLOT_MESH_LIMIT) {
				this.deleteBatchVertexArrays(slot, null);
			}
			vertexArrays = this.createBatchVertexArrays(mesh, slot.buffer);
			slot.vertexArrays.set(mesh, vertexArrays);
		}
		vertexArrays.slotSerial = slot.serial;
		// 첫 인스턴스의 행렬. (감기와 스킨 없는 그리기의 모형 행렬 칸, 다시 쓰는 칸에 옮긴다)
		const batchElements = this.#batchModelElements;
		for (let index = 0; index < 16; ++index) {
			batchElements[index] = instanceData[index];
		}
		this.#drawBoundsKind = DRAW_BOUNDS_INSTANCE_DATA;
		this.#isProbeBatch = true;
		this.drawWithCount(mesh, batchElements, count, options, null, parts, vertexArrays);
	}

	//==============================================================================
	// 모형과 묶음 자리의 버퍼를 함께 묶은 버텍스 어레이 짓기. (모형의 버텍스 어레이와 같은 꼴, 인스턴스 어트리뷰트만 자리의 버퍼에서)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { WebGLBuffer } buffer - 묶음 자리의 인스턴스 버퍼. (TOON_INSTANCE_FLOAT_COUNT 걸음)
	 * @returns { object } 몸과 바깥선의 버텍스 어레이. ({ body, outline, slotSerial, pointLightBuffer, pointLightVertexArray, pointLightKey }, 껍데기가 없으면 outline 은 null, 뒤의 칸은 applyInstancePointLights 가 쓴다)
	 * @private
	 */
	createBatchVertexArrays(mesh, buffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const body = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(body);
		this.attachBodyAttributes(mesh);
		this.attachInstanceAttributes(buffer);
		let outline = null;
		if (mesh.outlineVertexArray !== null) {
			outline = webGL2RenderingContext.createVertexArray();
			webGL2RenderingContext.bindVertexArray(outline);
			this.attachOutlineAttributes(mesh);
			this.attachInstanceAttributes(buffer);
		}
		webGL2RenderingContext.bindVertexArray(null);
		return { body: body, outline: outline, slotSerial: 0, pointLightBuffer: null, pointLightVertexArray: null, pointLightKey: null };
	}

	//==============================================================================
	// 묶음 자리의 버텍스 어레이 지우기. (mesh 가 null 이면 그 자리의 것 모두)
	//==============================================================================
	/**
	 * @param { object } slot - 묶음 자리.
	 * @param { object | null } mesh - 지울 모형. (null 이면 모두)
	 * @private
	 */
	deleteBatchVertexArrays(slot, mesh) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (const [slotMesh, vertexArrays] of slot.vertexArrays) {
			if (mesh !== null && slotMesh !== mesh) {
				continue;
			}
			webGL2RenderingContext.deleteVertexArray(vertexArrays.body);
			if (vertexArrays.outline !== null) {
				webGL2RenderingContext.deleteVertexArray(vertexArrays.outline);
			}
			if (vertexArrays.pointLightBuffer !== null) {
				webGL2RenderingContext.deleteBuffer(vertexArrays.pointLightBuffer);
			}
			slot.vertexArrays.delete(slotMesh);
		}
	}

	//==============================================================================
	// 프레임 블록의 값 쓰기. (FRAME_BLOCK_CHUNK 의 std140 자리, 보기와 투영과 카메라와 프레임 시각 칸은 Renderer3D 가 쓰고 여기서는 HDR, 그림자, 바깥선, 모서리 어둠, 점광 그림자 칸을 쓴다, 그림자나 점광 그림자가 없으면 그 행렬, 치우침과 아틀라스 칸은 앞의 값 그대로)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳. (FRAME_BLOCK_FLOAT_COUNT)
	 * @private
	 */
	writeFrameBlockValues(values) {
		super.writeFrameBlockValues(values);
		const shadowInput = this.readActiveShadowInput();
		const isRelativePass = this.isRelativePass();
		const renderOrigin = this.getRenderOrigin();
		if (shadowInput !== null) {
			if (isRelativePass && shadowInput.lightBasis !== null) {
				const relativeLightMatrix = createRelativeLightViewProjectionMatrix(shadowInput.lightBasis, renderOrigin);
				values.set(relativeLightMatrix.getElements(), 16);
			}
			else {
				values.set(shadowInput.lightViewProjectionMatrix.getElements(), 16);
			}
		}
		values[39] = this.#isHdrOutput ? 1 : 0;
		const outlineDistanceScale = this.#outlineDistanceScale;
		values[52] = outlineDistanceScale[0];
		values[53] = outlineDistanceScale[1];
		values[54] = outlineDistanceScale[2];
		values[55] = shadowInput !== null ? 1 : 0;
		values[58] = this.#outlineFadeDistance[0];
		values[59] = this.#outlineFadeDistance[1];
		if (shadowInput !== null) {
			values[60] = shadowInput.strength;
			values[61] = 1 / System.Math.max(1, shadowInput.resolution);
			// 해 그림자 치우침. (x 깊이, y 노멀 월드 거리, z 기울기 깊이, w 기울기 상한, readShadowBias, 반지름은 거르기를 따른다)
			const shadowBias = this.readShadowInputBias(shadowInput);
			values[164] = shadowBias[0];
			values[165] = shadowBias[1];
			values[166] = shadowBias[2];
			values[167] = shadowBias[3];
		}
		// 해 그림자 거르기. (x 셈 번호, y 표본 수, z 깊이 1 의 반그림자 텍셀, w 반지름 상한 텍셀, readShadowFilterSettings, 받을 그림자가 없으면 3x3 PCF 값)
		const shadowFilterSettings = shadowInput !== null ? this.readShadowInputFilterSettings(shadowInput) : DEFAULT_SHADOW_FILTER_SETTINGS;
		values[172] = shadowFilterSettings[0];
		values[173] = shadowFilterSettings[1];
		values[174] = shadowFilterSettings[2];
		values[175] = shadowFilterSettings[3];
		// 모서리 어둠 텍스처의 화면 원점. (이번 프레임 뷰포트의 왼쪽 아래, 걸지 않았으면 0)
		const ambientOcclusionInput = this.#ambientOcclusionInput;
		values[62] = ambientOcclusionInput !== null ? ambientOcclusionInput.origin[0] : 0;
		values[63] = ambientOcclusionInput !== null ? ambientOcclusionInput.origin[1] : 0;
		// 모서리 어둠이 직접 빛에 미치는 몫. (걸지 않았으면 0)
		values[168] = ambientOcclusionInput !== null ? ambientOcclusionInput.directLightingStrength : 0;
		// 점광 그림자. (칸 넷의 자리, 앞, 위, 첫 칸과 점광마다의 칸 번호, 없으면 0)
		const localShadowInput = this.readActiveLocalShadowInput();
		values.fill(0, 68, 164);
		if (localShadowInput !== null) {
			values[64] = localShadowInput.gridSize;
			values[65] = localShadowInput.tileSize;
			values[66] = localShadowInput.texelSize;
			values[67] = localShadowInput.strength;
			localShadowInput.lights.forEach((light, slot) => {
				if (light.lightIndex < TOON_MAXIMUM_POINT_LIGHTS) {
					values[132 + light.lightIndex * 4] = slot + 1;
				}
				const offset = slot * 4;
				values[68 + offset] = light.position[0] - renderOrigin[0];
				values[69 + offset] = light.position[1] - renderOrigin[1];
				values[70 + offset] = light.position[2] - renderOrigin[2];
				values[71 + offset] = light.near;
				values[84 + offset] = light.forward[0];
				values[85 + offset] = light.forward[1];
				values[86 + offset] = light.forward[2];
				values[87 + offset] = light.far;
				values[100 + offset] = light.up[0];
				values[101 + offset] = light.up[1];
				values[102 + offset] = light.up[2];
				values[103 + offset] = light.tangent;
				values[116 + offset] = light.firstTile;
			});
		}
	}

	//==============================================================================
	// 받은 해 그림자의 치우침. (거르기가 바뀌어 반지름이 달라졌으면 다시 셈한다, readShadowBias)
	//==============================================================================
	/**
	 * @param { object } shadowInput - setShadow 의 입력.
	 * @returns { Array<number> } readShadowBias 의 값.
	 * @private
	 */
	readShadowInputBias(shadowInput) {
		const biasRadius = readShadowFilterRadius(this.#shadowFilter);
		if (shadowInput.biasRadius !== biasRadius) {
			writeShadowBias(shadowInput.bias, shadowInput.lightViewProjectionMatrix, shadowInput.resolution, shadowInput.depthBias, shadowInput.normalBias, biasRadius);
			shadowInput.biasRadius = biasRadius;
		}
		return shadowInput.bias;
	}

	//==============================================================================
	// 받은 해 그림자의 거르기 셰이더 값. (거르기가 바뀌었을 때만 다시 셈한다, readShadowFilterSettings)
	//==============================================================================
	/**
	 * @param { object } shadowInput - setShadow 의 입력.
	 * @returns { Array<number> } readShadowFilterSettings 의 값.
	 * @private
	 */
	readShadowInputFilterSettings(shadowInput) {
		if (shadowInput.filterSettingsFilter !== this.#shadowFilter) {
			writeShadowFilterSettings(shadowInput.filterSettings, shadowInput.lightViewProjectionMatrix.getElements(), shadowInput.resolution, this.#shadowFilter, shadowInput.lightAngularRadius);
			shadowInput.filterSettingsFilter = this.#shadowFilter;
		}
		return shadowInput.filterSettings;
	}

	//==============================================================================
	// 캐릭터 칸의 빛 행렬 칸. (카메라 상대 패스면 렌더 원점을 뺀 것, 같은 원점이면 앞서 지은 것)
	//==============================================================================
	/**
	 * @param { object } characterInput - 받을 그림자의 캐릭터 칸. (applyShadowInput)
	 * @returns { Float32Array } 행렬 칸 16.
	 * @private
	 */
	readCharacterLightElements(characterInput) {
		if (!this.isRelativePass()) {
			return characterInput.lightViewProjectionMatrix.getElements();
		}
		const renderOrigin = this.getRenderOrigin();
		const relativeOrigin = characterInput.relativeOrigin;
		if (relativeOrigin === null || relativeOrigin[0] !== renderOrigin[0] || relativeOrigin[1] !== renderOrigin[1] || relativeOrigin[2] !== renderOrigin[2]) {
			characterInput.relativeElements = createRelativeLightViewProjectionMatrix(characterInput.lightBasis, renderOrigin).getElements();
			characterInput.relativeOrigin = [renderOrigin[0], renderOrigin[1], renderOrigin[2]];
		}
		return characterInput.relativeElements;
	}

	//==============================================================================
	// 캐릭터 그림자 칸과 그림자 꿰뚫음의 유니폼 올리기. (그 갈래를 넣은 툰 몸과 메시 꼴 Lit 만 부른다, 프로그램에 없는 유니폼과 같은 값은 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { boolean } isCharacterReceived - 캐릭터 칸까지 받을지. (그리기 꼴 receivesCharacterShadow)
	 * @param { number } shadowExtinction - 그림자 꿰뚫음 계수. (0 이면 끔)
	 * @private
	 */
	uploadShadowRegionUniforms(shaderProgram, isCharacterReceived, shadowExtinction) {
		const shadowInput = this.readActiveShadowInput();
		if (shadowInput === null) {
			return;
		}
		const characterInput = shadowInput.characterInput;
		if (characterInput !== null) {
			const regions = characterInput.regions;
			const bias = this.readShadowInputBias(characterInput);
			const filterSettings = this.readShadowInputFilterSettings(characterInput);
			this.writeUniformMatrix4(shaderProgram, "characterLightViewProjectionMatrix", this.readCharacterLightElements(characterInput));
			this.writeUniformFloats(shaderProgram, "characterShadowBias", 4, bias[0], bias[1], bias[2], bias[3]);
			this.writeUniformFloats(shaderProgram, "sceneShadowRegion", 4, regions[0], regions[1], regions[2], regions[3]);
			this.writeUniformFloats(shaderProgram, "characterShadowRegion", 4, regions[4], regions[5], regions[6], regions[7]);
			this.writeUniformFloats(shaderProgram, "characterShadowSettings", 2, isCharacterReceived ? 1 : 0, 1 / characterInput.resolution);
			this.writeUniformFloats(shaderProgram, "characterShadowFilterSettings", 4, filterSettings[0], filterSettings[1], filterSettings[2], filterSettings[3]);
		}
		if (shadowExtinction > 0) {
			this.writeUniformFloats(shaderProgram, "shadowExtinctionScale", 2, shadowExtinction * shadowInput.depthRange, characterInput !== null ? shadowExtinction * characterInput.depthRange : 0);
		}
	}

	//==============================================================================
	// 몸 프로그램의 빛 묶음 올리기. (같은 묶음, 같은 판, 같은 렌더 원점, 같은 덜기면 건너뛴다)
	// - 장면 빛(해, 바탕빛, 채움 빛, 점광)은 Renderer3D.uploadLightEnvironmentUniforms 가, 툰 빛 반응(림, 하이라이트, 그늘 램프, 빛 색 쓰기, 세기 막기)은 여기서 올린다.
// - 램프 줄(rampTextureRows)과 반사 램프 칸, 림 그늘과 역광은 그 갈래(rampRows, specularRamp, rimShade, backlight)를 넣은 몸만 올린다. (다른 몸에는 그 유니폼이 없다)
	// - removedLightMask 는 품질 덜기가 지웠는데 이 프로그램이 아직 가진 빛 갈래다. 그 갈래는 셰이더가 쓰지 않게 하는 값(림과 음영 림 세기 0, 하이라이트 세기 0, 램프 텍스처 끔,
	//   음영 단 0, 세기 막기 끔, 림 그늘 세기 0, 역광 색 0, 점광 갈래는 LIGHT_UPLOAD_NO_POINT_*)으로 올려 그 갈래를 지운 변형과 같은 화면이 된다.
	//==============================================================================
	/**
	 * @param { object } entry - 몸 프로그램 칸.
	 * @param { ToonLightSet } lightSet - 올릴 빛 묶음.
	 * @param { number } [removedLightMask] - 기여를 없앨 빛 낱말 비트. (기본 0)
	 * @param { number } [bakedLightMask] - 이 그리기가 구운 것으로 이미 받은 빛의 비트. (LightEnvironment.readBakedLightMask, 기본 0)
	 * @private
	 */
	uploadLightUniforms(entry, lightSet, removedLightMask = 0, bakedLightMask = 0) {
		const renderOrigin = this.getRenderOrigin();
		if (entry.lightSet === lightSet && entry.lightVersion === lightSet.getVersion() && entry.lightOrigin === renderOrigin && entry.lightRemovedMask === removedLightMask && entry.lightBakedMask === bakedLightMask) {
			return;
		}
		entry.lightSet = lightSet;
		entry.lightVersion = lightSet.getVersion();
		entry.lightOrigin = renderOrigin;
		entry.lightRemovedMask = removedLightMask;
		entry.placedLightSerial = -1; // 여덟 칸 유니폼을 장면의 앞 점광으로 다시 쓴다. (applyDrawPointLights 가 다시 놓는다)
		entry.lightBakedMask = bakedLightMask;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderProgram = entry.program;
		const lightResponse = lightSet.getLightResponse();
		const rimLight = lightResponse.getRimLight();
		const specular = lightResponse.getSpecular();
		const shadeRamp = lightResponse.getShadeRamp();
		const isRemoved = (bit) => {
			return (removedLightMask & bit) !== 0;
		};
		this.uploadLightEnvironmentUniforms(shaderProgram, lightSet.getLightEnvironment(), readRemovedPointParts(removedLightMask));
		clearBakedLightUniforms(webGL2RenderingContext, shaderProgram, bakedLightMask);
		webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("rimLight"), rimLight.color[0], rimLight.color[1], rimLight.color[2], isRemoved(TOON_LIGHT_FEATURE_RIM) ? 0 : rimLight.power);
		webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("rimShape"), rimLight.feather, rimLight.lightMask);
		const shadeRimLight = lightResponse.getShadeRimLight();
		webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("shadeRimLight"), shadeRimLight.color[0], shadeRimLight.color[1], shadeRimLight.color[2], isRemoved(TOON_LIGHT_FEATURE_SHADE_RIM) ? 0 : shadeRimLight.power);
		// 빛 색 쓰기는 0 ~ 1 몫이다. (참 거짓은 1 과 0, 셰이더가 mix 로 섞는다)
		const lightColorUsage = lightResponse.getLightColorUsageAmount();
		webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("lightColorUsage"), lightColorUsage.base, lightColorUsage.shade, lightColorUsage.highlight, lightColorUsage.rim);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("lightColorUsageExtra"), lightColorUsage.shadeRim, lightColorUsage.matcap, lightColorUsage.angelRing);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("specularLight"), isRemoved(TOON_LIGHT_FEATURE_SPECULAR) ? 0 : specular.strength, specular.exponent, specular.feather);
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("specularColor"), specular.color[0], specular.color[1], specular.color[2]);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("energyNormalized"), lightResponse.getLightModel().isEnergyNormalized ? 1 : 0);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("lightIntensityLimit"), lightResponse.isLightIntensityLimited() && !isRemoved(TOON_LIGHT_FEATURE_INTENSITY_LIMIT) ? 1 : 0);
		const shadePositionValues = this.#shadePositionValues;
		const shadeFeatherValues = this.#shadeFeatherValues;
		const shadeColorValues = this.#shadeColorValues;
		shadePositionValues.fill(0);
		shadeFeatherValues.fill(0);
		shadeColorValues.fill(0);
		const shadeStopCount = shadeRamp.positions.length;
		for (let stopIndex = 0; stopIndex < shadeStopCount; ++stopIndex) {
			shadePositionValues[stopIndex] = shadeRamp.positions[stopIndex];
			shadeFeatherValues[stopIndex] = shadeRamp.feathers[stopIndex];
			shadeColorValues.set(shadeRamp.colors[stopIndex], stopIndex * 3);
		}
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("shadeStopCount"), isRemoved(TOON_LIGHT_FEATURE_SHADE_STOPS) ? 0 : shadeStopCount);
		webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("shadeStopPositions"), shadePositionValues);
		webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("shadeStopFeathers"), shadeFeatherValues);
		webGL2RenderingContext.uniform3fv(shaderProgram.getUniformLocation("shadeStopColors"), shadeColorValues);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("shadeHalfLambert"), shadeRamp.isHalfLambert ? 1 : 0);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("rampTextureEnabled"), lightResponse.getRampTexture() !== null && !isRemoved(TOON_LIGHT_FEATURE_RAMP_TEXTURE) ? 1 : 0);
		const entryLightFeatureMask = entry.lightFeatureMask !== undefined ? entry.lightFeatureMask : 0;
		if ((entryLightFeatureMask & TOON_LIGHT_FEATURE_RAMP_ROWS) !== 0) {
			// 확산 줄 수와 전체 줄 수. (반사 줄이 있으면 확산 줄 수만큼 아래에 더 있다)
			const rampTextureOptions = lightResponse.getRampTextureOptions();
			webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("rampTextureRows"), rampTextureOptions.rowCount, rampTextureOptions.rowCount * (rampTextureOptions.hasSpecularRows ? 2 : 1));
		}
		if ((entryLightFeatureMask & TOON_LIGHT_FEATURE_SPECULAR_RAMP) !== 0) {
			const specularRamp = lightResponse.getSpecularRamp();
			const specularPositionValues = this.#specularPositionValues;
			const specularFeatherValues = this.#specularFeatherValues;
			const specularColorValues = this.#specularColorValues;
			specularPositionValues.fill(0);
			specularFeatherValues.fill(0);
			specularColorValues.fill(0);
			const specularStopCount = specularRamp.positions.length;
			for (let stopIndex = 0; stopIndex < specularStopCount; ++stopIndex) {
				specularPositionValues[stopIndex] = specularRamp.positions[stopIndex];
				specularFeatherValues[stopIndex] = specularRamp.feathers[stopIndex];
				specularColorValues.set(specularRamp.colors[stopIndex], stopIndex * 3);
			}
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("specularStopCount"), specularStopCount);
			webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("specularStopPositions"), specularPositionValues);
			webGL2RenderingContext.uniform1fv(shaderProgram.getUniformLocation("specularStopFeathers"), specularFeatherValues);
			webGL2RenderingContext.uniform3fv(shaderProgram.getUniformLocation("specularStopColors"), specularColorValues);
		}
		if ((entryLightFeatureMask & TOON_LIGHT_FEATURE_RIM_LIFT) !== 0) {
			webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("rimLift"), isRemoved(TOON_LIGHT_FEATURE_RIM_LIFT) ? 0 : lightResponse.getRimLift());
		}
		if ((entryLightFeatureMask & TOON_LIGHT_FEATURE_RIM_SHADE) !== 0) {
			const rimShade = lightResponse.getRimShade();
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("rimShadeColor"), rimShade.color[0], rimShade.color[1], rimShade.color[2], isRemoved(TOON_LIGHT_FEATURE_RIM_SHADE) ? 0 : rimShade.strength);
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("rimShadeShape"), rimShade.border, rimShade.feather, rimShade.fresnelPower, rimShade.normalStrength);
		}
		if ((entryLightFeatureMask & TOON_LIGHT_FEATURE_BACKLIGHT) !== 0) {
			const backlight = lightResponse.getBacklight();
			const backlightColorScale = isRemoved(TOON_LIGHT_FEATURE_BACKLIGHT) ? 0 : 1;
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("backlightColor"), backlight.color[0] * backlightColorScale, backlight.color[1] * backlightColorScale, backlight.color[2] * backlightColorScale);
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("backlightShape"), backlight.border, backlight.feather, backlight.directivity, backlight.viewInfluence);
			webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("backlightOptions"), backlight.receivesShadow ? 1 : 0, backlight.isBackfaceDisabled ? 1 : 0);
		}
	}

	//==============================================================================
	// 그리기마다의 공용 유니폼 올리기. (모형 행렬, 뼈대, 인스턴싱)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16.
	 * @param { boolean } isSkinned - 뼈대로 움직일지.
	 * @param { number } instancedMode - 0 아님, 1 인스턴스 행렬과 틴트, 2 인스턴스 틴트만
	 * @param { Float32Array | null } jointMatrices - 본 행렬의 수. (뼈대가 아니면 null)
	 * @param { ArrayLike<number> | null } [instanceOrigin] - 영구 인스턴스 버퍼의 행렬에 더할 옮김. ([x, y, z], 기본 null 이면 0)
	 * @param { boolean } [isSkinnedDrawable] - 스킨 모형의 드로어블인지. (모형마다의 뼈 행렬 버퍼에 올린다, 기본 false)
	 */
	uploadDrawUniforms(shaderProgram, modelElements, isSkinned, instancedMode, jointMatrices, instanceOrigin = null, isSkinnedDrawable = false) {
		this.writeUniformMatrix4(shaderProgram, "modelMatrix", modelElements);
		this.writeUniformFloats(shaderProgram, "instanced", 1, instancedMode);
		if (this.#instanceValues !== null) {
			uploadInstanceValues(this.getWebGL2RenderingContext(), shaderProgram, this.#instanceValues);
		}
		// 인스턴스 행렬 길의 옮김. (0 아닌 값을 쓴 적이 없으면 건드리지 않아 예전과 같은 GL 부름)
		if (instancedMode === 1) {
			if (instanceOrigin !== null) {
				this.writeUniformFloats(shaderProgram, "instanceOrigin", 3, instanceOrigin[0], instanceOrigin[1], instanceOrigin[2]);
				this.#isInstanceOriginWritten = true;
			}
			else if (this.#isInstanceOriginWritten) {
				this.writeUniformFloats(shaderProgram, "instanceOrigin", 3, 0, 0, 0);
			}
		}
		this.writeUniformFloats(shaderProgram, "skinned", 1, isSkinned ? 1 : 0);
		if (isSkinned && isSkinnedDrawable) {
			this.uploadDrawableJointMatrices(jointMatrices);
		}
		else if (isSkinned) {
			this.uploadJointMatrices(jointMatrices);
		}
	}

	//==============================================================================
	// 텍스처 유닛에 묶기. (없으면 흰 텍스처)
	//==============================================================================
	/**
	 * @param { number } unit - 텍스처 유닛 번호.
	 * @param { WebGLTexture | null | undefined } texture - 묶을 텍스처. (없으면 흰 텍스처)
	 * @private
	 */
	bindTextureUnit(unit, texture) {
		this.bindTexture2D(unit, texture !== undefined && texture !== null ? this.resolveStreamedTexture(texture) : this.#whiteTexture);
	}

	//==============================================================================
	// 앞면 감김 방향 걸기. (상태 캐시가 같은 값이라고 기억하면 건너뛴다, 부르는 쪽의 상태로 그리는 패스면 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { number } mode - 앞면 감김 방향. (CW, CCW)
	 * @private
	 */
	applyFrontFace(mode) {
		if (this.#directPass === null && !this.#stateCache.isFrontFace(mode)) {
			this.getWebGL2RenderingContext().frontFace(mode);
		}
	}

	//==============================================================================
	// 가릴 면 걸기. (상태 캐시가 같은 값이라고 기억하면 건너뛴다, 부르는 쪽의 상태로 그리는 패스면 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { number } mode - 가릴 면. (FRONT, BACK)
	 * @private
	 */
	applyCullFace(mode) {
		if (this.#directPass === null && !this.#stateCache.isCullFace(mode)) {
			this.getWebGL2RenderingContext().cullFace(mode);
		}
	}

	//==============================================================================
	// 버텍스 어레이 묶기. (상태 캐시가 같은 것이라고 기억하면 건너뛴다)
	//==============================================================================
	/**
	 * @param { WebGLVertexArrayObject | null } vertexArray - 묶을 버텍스 어레이.
	 * @private
	 */
	applyVertexArray(vertexArray) {
		if (!this.#stateCache.isVertexArrayBound(vertexArray)) {
			this.getWebGL2RenderingContext().bindVertexArray(vertexArray);
		}
	}

	//==============================================================================
	// 유니폼 값 기억하며 올리기. (프로그램마다 이름별로 마지막에 올린 값을 기억해 같은 값이면 GL 에 다시 올리지 않는다)
	// - 유니폼 값은 프로그램에 남으므로 프로그램이 같은 동안 같은 값은 다시 올릴 필요가 없다. (three.js 의 WebGLUniforms 캐시와 같은 꼴)
	// - 렌더러 밖의 코드가 같은 유니폼을 바꿨을 수 있는 때는 기억을 잊는다:
	//   프레임과 그림자 판의 시작, applyFrameState(단계 콜백과 화면 공간 바깥선 뒤), 상태 되돌리기, 그 프로그램의 onBeforeDraw 를 부른 뒤.
	// - 값은 주어진 수 그대로 견준다. (0 과 -0 도 가른다, NaN 은 늘 다시 올린다) 셰이더에서 빠진 유니폼(위치 null)은 올리지 않는다.
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 유니폼을 가진 프로그램.
	 * @param { string } uniformName - 유니폼 이름.
	 * @returns { object } 그 유니폼의 칸. ({ location, serial, values, count(배열의 쓴 수) })
	 * @private
	 */
	readUniformSlot(shaderProgram, uniformName) {
		let slotTable = shaderProgram === this.#slotTableProgram ? this.#slotTable : this.#uniformSlotTable.get(shaderProgram);
		if (slotTable === undefined) {
			slotTable = new System.Map();
			this.#uniformSlotTable.set(shaderProgram, slotTable);
		}
		this.#slotTableProgram = shaderProgram;
		this.#slotTable = slotTable;
		let slot = slotTable.get(uniformName);
		if (slot === undefined) {
			slot = { location: shaderProgram.getUniformLocation(uniformName), serial: 0, values: null, count: 0 };
			slotTable.set(uniformName, slot);
		}
		return slot;
	}

	//==============================================================================
	// 모든 프로그램의 기억한 유니폼 값 잊기. (다음 그리기가 모두 다시 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	forgetAllUniformValues() {
		this.#uniformSerial += 1;
		super.forgetAllUniformValues();
	}

	//==============================================================================
	// 기억한 유니폼 블록과 텍스처 묶음만 잊기. (바깥선 블록과 환경과 반사 프로브까지, 유니폼 값은 그대로)
	//==============================================================================
	/**
	 * @private
	 */
	forgetBlockBindings() {
		this.#outlineBlocks.boundBlock = null;
		this.#boundReflectionProbeTexture = null;
		if (this.#environmentBlockBuffer !== null) {
			this.#environmentBlockBuffer.forgetBinding();
		}
		if (this.#pointLightList !== null) {
			this.#pointLightList.forgetBinding();
		}
		super.forgetBlockBindings();
	}

	//==============================================================================
	// 환경광 블록과 반사 큐브맵 묶기. (환경맵을 받는 그리기마다, 묶였고 값이 그대로면 건너뛴다)
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 환경맵을 받은 장면 빛. (프로브가 남긴 몫을 받을 때는 환경맵이 없어도 된다)
	 * @param { boolean } isReflection - 반사 큐브맵도 묶을지.
	 * @param { number } [hemisphereScale] - 환경맵이 없을 때 반구 바탕빛에 곱할 배. (빛 꼴이 ÷π 면 1 / π)
	 * @private
	 */
	bindEnvironment(lightEnvironment, isReflection, hemisphereScale = 1) {
		if (this.#environmentBlockBuffer === null) {
			this.#environmentBlockBuffer = new EnvironmentBlockBuffer(this.getWebGL2RenderingContext());
		}
		this.#environmentBlockBuffer.bind(lightEnvironment, isReflection, hemisphereScale);
	}

	//==============================================================================
	// 프로브를 찍는 프레임 시작. (ProbeCaptureTarget 이 판을 묶고 비운 뒤 부른다, 선형 HDR 색으로, 모서리 어둠과 화면 사각형 없이)
	// - 카메라 상대 렌더링이면 찍는 자리가 렌더 원점이다.
	// - 뒷면 패스는 앞면과 뒷면을 뒤집어 그리고, 앞서 찍은 깊이보다 가까운 것만 칠하며, 하늘과 바깥선 껍데기를 그리지 않는다.
	//==============================================================================
	/**
	 * @param { ProbeCaptureView } view - 찍는 보기.
	 * @private
	 */
	beginCaptureFrame(view) {
		const screenRect = this.getScreenRect();
		this.#captureState = { isHdrOutput: this.#isHdrOutput, ambientOcclusionInput: this.#ambientOcclusionInput, screenRect: screenRect !== null ? { ...screenRect } : null };
		this.setHdrOutput(true);
		this.#ambientOcclusionInput = null;
		this.clearScreenRect();
		this.#isBackfaceCapture = view.isBackface;
		if (this.isCameraRelativeRendering()) {
			this.beginFrame(view.createRelativeViewProjectionMatrix(), view.position.slice());
			return;
		}
		this.beginFrame(view.viewProjectionMatrix);
	}

	//==============================================================================
	// 프로브를 찍는 프레임 끝. (바꾼 값을 되돌린다)
	//==============================================================================
	/**
	 * @private
	 */
	endCaptureFrame() {
		const captureState = this.#captureState;
		this.#captureState = null;
		this.#isBackfaceCapture = false;
		this.endFrame();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		this.setHdrOutput(captureState.isHdrOutput);
		this.#ambientOcclusionInput = captureState.ambientOcclusionInput;
		if (captureState.screenRect !== null) {
			this.setScreenRect(captureState.screenRect.x, captureState.screenRect.y, captureState.screenRect.width, captureState.screenRect.height);
		}
	}

	//==============================================================================
	// 프레임의 그리기 상태 걸기. (Renderer3D 의 것에, 뒷면만 그리는 프로브 패스는 더 가까운 것만 칠하게 한다)
	//==============================================================================
	applyFrameState() {
		super.applyFrameState();
		if (this.#isBackfaceCapture) {
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			webGL2RenderingContext.depthFunc(webGL2RenderingContext.LESS);
		}
	}

	//==============================================================================
	// 보기가 거울에 비쳤는지 반환. (뒷면만 그리는 프로브 패스는 앞면과 뒷면을 바꿔 그리려고 뒤집어 돌려준다)
	//==============================================================================
	/**
	 * @returns { boolean } 비쳤으면 true.
	 * @private
	 */
	isFrameMirrored() {
		return super.isFrameMirrored() !== this.#isBackfaceCapture;
	}

	//==============================================================================
	// 물체가 비출 반사 프로브를 골라 장면 낱말에 넣기. (PROBE_SPHERE 에 물체의 경계 구를 쓴 뒤, 고른 것은 PROBE_SELECTION 에 남는다)
	// - 섞지 않는 품질이면 프로브 하나만 비추므로 환경 반사를 뺀다. (샘플러와 변형을 아낀다)
	// - 닿는 프로브가 없으면 환경만 받는 몸 그대로다. 환경맵이 없는 장면은 구역 안팎의 셈이 이어지게 몫이 0 인 채로 넣는다.
	//==============================================================================
	/**
	 * @param { object } table - readMeshShaderTable 의 결과.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { ReflectionProbeGroup } reflectionProbes - 비출 무리.
	 * @param { number } sceneKeywordMask - 장면 낱말.
	 * @returns { number } 장면 낱말.
	 * @private
	 */
	addReflectionProbeKeywords(table, lightEnvironment, reflectionProbes, sceneKeywordMask) {
		const isBlending = lightEnvironment.isReflectionProbeBlending();
		reflectionProbes.selectProbes(PROBE_SPHERE, isBlending, PROBE_SELECTION);
		if (PROBE_SELECTION.first === null) {
			const environmentMap = lightEnvironment.getEnvironmentMap();
			if (!isBlending || (environmentMap !== null && environmentMap.getSphericalHarmonics() !== null)) {
				return sceneKeywordMask;
			}
		}
		let mask = sceneKeywordMask | table.reflectionProbe;
		if (isBlending) {
			mask |= table.reflectionProbeBlending;
		}
		else {
			mask &= ~table.environmentReflection;
		}
		return lightEnvironment.isReflectionProbeBoxProjection() ? mask | table.reflectionProbeBoxProjection : mask;
	}

	//==============================================================================
	// 고른 반사 프로브의 값과 배열 텍스처 올리기. (앞서 올린 것과 같은 프로브, 같은 판, 같은 렌더 원점이면 값은 건너뛴다)
	//==============================================================================
	/**
	 * @param { object } entry - 프로그램 칸.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { ReflectionProbeGroup } reflectionProbes - 비출 무리.
	 * @private
	 */
	uploadReflectionProbes(entry, lightEnvironment, reflectionProbes) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const { first, second } = PROBE_SELECTION;
		const firstVersion = first !== null ? first.getVersion() : 0;
		const secondVersion = second !== null ? second.getVersion() : 0;
		const renderOrigin = this.getRenderOrigin();
		if (entry.probeFirstVersion !== firstVersion || entry.probeSecondVersion !== secondVersion || entry.probeOrigin !== renderOrigin || entry.probeIntensity !== lightEnvironment.getReflectionIntensity()) {
			entry.probeFirstVersion = firstVersion;
			entry.probeSecondVersion = secondVersion;
			entry.probeOrigin = renderOrigin;
			entry.probeIntensity = lightEnvironment.getReflectionIntensity();
			reflectionProbes.writeSelectionValues(this.#reflectionProbeValues, PROBE_SELECTION, renderOrigin, entry.probeIntensity);
			webGL2RenderingContext.uniform4fv(entry.program.getUniformLocation(REFLECTION_PROBE_VALUES_NAME), this.#reflectionProbeValues);
		}
		if (this.#boundReflectionProbeTexture !== reflectionProbes.getTexture()) {
			this.#boundReflectionProbeTexture = reflectionProbes.getTexture();
			this.applyActiveTexture(webGL2RenderingContext.TEXTURE0 + REFLECTION_PROBE_TEXTURE_UNIT);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D_ARRAY, this.#boundReflectionProbeTexture);
		}
	}

	//==============================================================================
	// 물체 자리의 라이트 프로브 올리기. (PROBE_SPHERE 에 물체의 경계 구를 쓴 뒤, 그리기마다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 쓰는 프로그램.
	 * @param { ToonLightSet } lightSet - 빛 묶음. (장면 빛에 값이 든 라이트 프로브가 있는 것)
	 * @private
	 */
	uploadLightProbes(shaderProgram, lightSet) {
		const lightEnvironment = lightSet.getLightEnvironment();
		const hemisphereScale = lightSet.getLightResponse().getLightModel().isEnergyNormalized ? 1 / System.Math.PI : 1;
		lightEnvironment.getLightProbes().writeIrradianceVectors(this.#lightProbeValues, PROBE_SPHERE, lightEnvironment.readBaseIrradianceVectors(hemisphereScale));
		this.#lightProbeValues[3] = lightEnvironment.getReflectionIntensity();
		this.getWebGL2RenderingContext().uniform4fv(shaderProgram.getUniformLocation(LIGHT_PROBE_VALUES_NAME), this.#lightProbeValues);
	}

	//==============================================================================
	// 그리기의 라이트맵 올리기. (텍스처를 묶고 아틀라스 안 자리와 설정을 올린다, 값이 같으면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 쓰는 프로그램.
	 * @param { Lightmap } lightmap - 받을 라이트맵.
	 * @param { Array<number> | null | undefined } scaleOffset - 그리기 꼴의 lightmapScaleOffset.
	 * @param { number } reflectionIntensity - 환경 반사가 없을 때 라이트맵을 비추는 세기.
	 * @param { boolean } isDirectional - 방향 라이트맵도 묶을지.
	 * @private
	 */
	uploadLightmap(shaderProgram, lightmap, scaleOffset, reflectionIntensity, isDirectional) {
		const values = scaleOffset !== undefined && scaleOffset !== null ? scaleOffset : DEFAULT_LIGHTMAP_SCALE_OFFSET;
		this.writeUniformFloats(shaderProgram, LIGHTMAP_SCALE_OFFSET_NAME, 4, values[0], values[1], values[2], values[3]);
		this.writeUniformFloats(shaderProgram, LIGHTMAP_SETTINGS_NAME, 2, lightmap.getRgbmRange(), reflectionIntensity);
		this.writeUniform1i(shaderProgram, LIGHTMAP_SAMPLER_NAME, LIGHTMAP_TEXTURE_UNIT);
		this.bindTexture2D(LIGHTMAP_TEXTURE_UNIT, lightmap.getColorTexture());
		if (isDirectional) {
			this.writeUniform1i(shaderProgram, LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_TEXTURE_UNIT);
			this.bindTexture2D(LIGHTMAP_DIRECTION_TEXTURE_UNIT, lightmap.getDirectionTexture());
		}
	}

	//==============================================================================
	// 툰 몸의 샘플러가 한도를 넘으면 라이트맵 갈래 빼기. (방향 라이트맵부터, 그래도 넘으면 라이트맵을 빼고 하늘과 땅 반구와 실시간 빛으로 그린다)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } material - 재질.
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @returns { number } 빛 낱말.
	 * @private
	 */
	limitLightmapFeatures(material, featureMask, lightFeatureMask) {
		if ((lightFeatureMask & TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE) === 0) {
			return lightFeatureMask;
		}
		const materialSamplerCount = readMaterialSamplerCount(material);
		if (materialSamplerCount + readBuiltinSamplerCount(featureMask, lightFeatureMask) <= SHADER_MAXIMUM_SAMPLERS) {
			return lightFeatureMask;
		}
		const mask = lightFeatureMask & ~TOON_LIGHT_FEATURE_LIGHTMAP_DIRECTION;
		return materialSamplerCount + readBuiltinSamplerCount(featureMask, mask) <= SHADER_MAXIMUM_SAMPLERS ? mask : mask & ~TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE;
	}

	//==============================================================================
	// 구운 것을 받는 그리기의 장면 낱말. (라이트맵 갈래를 켜고, 직접까지 구운 빛의 갈래를 끈다)
	// - 구운 해는 그림자도 구웠으니 해 그림자 갈래를 뺀다. 구운 채움 빛은 채움 빛 갈래를, 점광이 모두 구운 것이면 점광 갈래를 뺀다. (빠진 만큼 셈과 샘플러가 준다)
	//==============================================================================
	/**
	 * @param { object } table - readMeshShaderTable 의 결과.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { number } sceneKeywordMask - 장면 낱말.
	 * @param { string } indirectMode - 받는 바탕빛 길.
	 * @param { number } bakedLightMask - 구운 것으로 이미 받은 빛의 비트.
	 * @returns { number } 장면 낱말.
	 * @private
	 */
	applyBakedKeywords(table, lightEnvironment, sceneKeywordMask, indirectMode, bakedLightMask) {
		let mask = sceneKeywordMask;
		if (indirectMode === IndirectMode.lightmap || indirectMode === IndirectMode.directionalLightmap) {
			mask |= table.lightmap | (indirectMode === IndirectMode.directionalLightmap ? table.lightmapDirection : 0) | (lightEnvironment.isLightmapBicubic() ? table.lightmapBicubic : 0);
		}
		if (bakedLightMask === 0) {
			return mask;
		}
		if ((bakedLightMask & BAKED_SUN_BIT) !== 0) {
			mask &= ~(table.shadow | table.softShadow | table.shadowCompare | table.characterShadow);
		}
		if ((bakedLightMask & BAKED_FILL_BIT) !== 0) {
			mask &= ~table.fillLight;
		}
		const pointLightBits = (1 << lightEnvironment.getPointLightCount()) - 1;
		if ((bakedLightMask & pointLightBits) === pointLightBits) {
			mask &= ~(table.pointLights | table.localShadow);
		}
		return mask;
	}

	//==============================================================================
	// 자동 인스턴싱의 프로브 열쇠. (같은 열쇠끼리만 한 번에 그린다, 프로브를 받지 않는 그리기는 0)
	// - 라이트맵을 받는 그리기는 물체마다 아틀라스 안 자리가 달라 묶지 않는다.
	// - 라이트 프로브를 받는 그리기는 자리마다 빛이 달라 묶지 않는다. (묶으려면 재질의 IndirectSource 를 environment 로)
	//==============================================================================
	/**
	 * @param { object } item - 그리기 줄이 담은 것. (보통 모형 하나)
	 * @returns { number } 0 은 프로브와 상관없음, -1 은 묶지 않음, 나머지는 고른 반사 프로브 둘의 번호를 엮은 수.
	 * @private
	 */
	readProbeBatchKey(item) {
		const state = item.state;
		const material = state[DRAW_STATE_MATERIAL];
		if (this.isShadowPass()) {
			return 0;
		}
		const lightSet = state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : this.#lightSet;
		const lightEnvironment = lightSet.getLightEnvironment();
		const lightmap = lightEnvironment.readLightmap(item.options.lightmapIndex);
		if (material === null || material.getShader() === null) {
			if (lightmap !== null && lightSet.getLightResponse().isLightmapDiffuse()) {
				return -1;
			}
			return lightSet.getLightResponse().isLightProbeDiffuse() && lightEnvironment.readActiveLightProbes() !== null ? -1 : 0;
		}
		const indirectMode = this.readMeshIndirectMode(material.getShader(), material, lightEnvironment, false, lightmap);
		if (indirectMode === IndirectMode.lightProbe || indirectMode === IndirectMode.lightmap || indirectMode === IndirectMode.directionalLightmap) {
			return -1;
		}
		const reflectionProbes = this.readMeshShaderTable(material.getShader()).reflectionProbe !== 0 ? lightEnvironment.readActiveReflectionProbes() : null;
		if (reflectionProbes === null) {
			return 0;
		}
		const modelElements = this.readShiftedModelElements(item.modelMatrix.getElements(), item.options.worldOffset, this.#shiftedModelElements);
		this.writeDrawSphere(PROBE_SPHERE, { mesh: item.mesh, modelElements: modelElements, instanceCount: 0, instanceBuffer: null, drawBoundsKind: DRAW_BOUNDS_MODEL }, item.options.probeAnchor, this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, null, true);
		reflectionProbes.selectProbes(PROBE_SPHERE, lightEnvironment.isReflectionProbeBlending(), PROBE_SELECTION);
		return 1 + (PROBE_SELECTION.first !== null ? PROBE_SELECTION.first.getId() * PROBE_BATCH_KEY_SCALE : 0) + (PROBE_SELECTION.second !== null ? PROBE_SELECTION.second.getId() : 0);
	}

	//==============================================================================
	// 배경 하늘을 그릴지. (기본 빛 묶음의 장면 빛이 하늘을 보이게 했고 환경맵이 있으면)
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 true. (LightEnvironment.setSkyVisible)
	 */
	isSkyVisible() {
		const lightEnvironment = this.#lightSet.getLightEnvironment();
		return lightEnvironment.isSkyVisible() && lightEnvironment.getEnvironmentMap() !== null && lightEnvironment.getEnvironmentMap().getSphericalHarmonics() !== null;
	}

	//==============================================================================
	// 배경 하늘 그리기. (beginFrame 과 endFrame 사이, 불투명한 것을 다 그린 뒤 비치는 것 앞에 부른다, 그림자 패스에서는 그리지 않는다)
	// - 기본 빛 묶음의 장면 빛이 받은 환경맵을 가장 먼 깊이로 그린다. 보이게 하지 않았으면(LightEnvironment.setSkyVisible) 아무것도 하지 않는다.
	// - DrawQueue3D 는 불투명한 몸과 단계 afterOpaque 뒤, 재질 추가 패스(툰 바깥선 껍데기)와 화면 공간 바깥선 앞에 저절로 부른다.
	//==============================================================================
	/**
	 * @example <caption>바로 그리는 프레임에 절차 하늘을 배경으로 깔기</caption>
	 * import { ToonRenderer, EnvironmentMap, ProceduralSky, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const lightEnvironment = renderer.getLightSet().getLightEnvironment();
	 * lightEnvironment.setEnvironmentMap(EnvironmentMap.createFromSky(webGL2RenderingContext, new ProceduralSky()));
	 * lightEnvironment.setSkyVisible(true);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.9, 2, 0.1, 50));
	 * renderer.drawSky();
	 * renderer.endFrame();
	 * if (!renderer.isSkyVisible() || webGL2RenderingContext.getError() !== 0) {
	 * 	throw new Error("the sky was not drawn");
	 * }
	 */
	drawSky() {
		if (this.isShadowPass() || this.#isBackfaceCapture || !this.isSkyVisible()) {
			return;
		}
		if (this.#skyRenderer === null) {
			this.#skyRenderer = new SkyRenderer(this.getWebGL2RenderingContext(), this.getColorSpace());
		}
		this.uploadFrameBlock();
		this.#skyRenderer.draw(this.#lightSet.getLightEnvironment());
		this.forgetAllUniformValues();
		this.getFrameStatistics().drawCallCount += 1;
	}

	//==============================================================================
	// 프레임 시작. (Renderer3D.beginFrame 앞에 텍스처 품질과 품질 따르기, 받은 그림자를 맞추고, 뒤에 모서리 어둠 텍스처의 화면 원점을 읽는다)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewProjectionMatrix - 보기와 투영 행렬. (투영 x 보기, renderOrigin 을 주면 월드 자리에서 그것을 뺀 점을 받는 행렬)
	 * @param { Array<number> | null } [renderOrigin] - 렌더 원점. ([x, y, z] 64 비트 수, 기본 null 이면 월드 원점이고 카메라 상대가 아니다)
	 * @example <caption>보기와 투영 행렬로 프레임을 열고 상자 하나 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c8a070");
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const viewProjectionMatrix = Matrix4.createPerspective(0.8, 1, 0.1, 20);
	 * viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
	 * renderer.beginFrame(viewProjectionMatrix);
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * if (renderer.getFrameStatistics().drawnObjectCount !== 1) {
	 * 	throw new Error("unexpected statistics");
	 * }
	 * renderer.deleteMesh(mesh);
	 */
	beginFrame(viewProjectionMatrix, renderOrigin = null) {
		this.applyTextureQuality();
		this.followQualitySettings();
		this.refreshShadowInputs();
		this.#lightSet.getLightEnvironment().prepareEnvironment();
		super.beginFrame(viewProjectionMatrix, renderOrigin);
		const ambientOcclusionInput = this.#ambientOcclusionInput;
		if (ambientOcclusionInput !== null) {
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
			ambientOcclusionInput.origin = [viewport[0], viewport[1]];
		}
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스 시작. (Renderer3D.beginDirectPass 앞에 품질, 받는 그림자, 환경을 맞춘다)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } viewProjectionElements - 보기와 투영 행렬의 수 16.
	 * @param { object } directPass - 패스의 값. (Renderer3D.beginDirectPass 의 칸에 isDepthSolid 그림자 깊이에서 알파 시험을 하지 않을지, isPlain 꼴 없이 스킨 모형을 그리는지, probeSphere 프로브를 고를 월드 구 [x, y, z, 반지름] 이나 null,
	 *   shadow 판이 없을 때 받을 그림자(writeTextureShadowInput), shadowStrength 그림자 세기)
	 * @private
	 */
	beginDirectPass(viewProjectionElements, directPass) {
		this.followQualitySettings();
		if (!directPass.isDepthOnly) {
			this.refreshShadowInputs();
			this.applyShadowStrength(directPass.shadowStrength);
			this.writeTextureShadowInput(this.#isShadowEnabled ? directPass.shadow : null, directPass.shadowStrength);
			this.#lightSet.getLightEnvironment().prepareEnvironment();
		}
		super.beginDirectPass(viewProjectionElements, directPass);
		this.#directPass = directPass;
		this.#directFirstTexture = !directPass.isDepthOnly && this.readActiveLocalShadowInput() !== null ? this.readFirstUnitTexture() : undefined;
		const ambientOcclusionInput = this.#ambientOcclusionInput;
		if (ambientOcclusionInput !== null && !directPass.isDepthOnly) {
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
			if (ambientOcclusionInput.origin[0] !== viewport[0] || ambientOcclusionInput.origin[1] !== viewport[1]) {
				ambientOcclusionInput.origin = [viewport[0], viewport[1]];
				this.markFrameChanged();
			}
		}
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스 끝. (점광 그림자나 툰의 그림자를 묶은 유닛 0 은 앞의 텍스처로 돌린다, 비교 깊이 텍스처가 남으면 그 유닛을 실수 샘플러로 읽는 다른 프로그램의 그리기를 WebGL 이 거부한다)
	//==============================================================================
	/**
	 * @private
	 */
	endDirectPass() {
		this.#directPass = null;
		this.#isPlainDrawing = false;
		if (this.#directFirstTexture !== undefined) {
			this.bindTexture2D(0, this.#directFirstTexture);
			this.#directFirstTexture = undefined;
		}
		super.endDirectPass();
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스가 정한 구로 프로브 고르기. (PROBE_SPHERE 를 덮는다, 정하지 않았으면 그대로)
	//==============================================================================
	/**
	 * @private
	 */
	applyDirectProbeSphere() {
		if (this.#directPass !== null && this.#directPass.probeSphere !== null) {
			for (let index = 0; index < 4; ++index) {
				PROBE_SPHERE[index] = this.#directPass.probeSphere[index];
			}
		}
	}

	//==============================================================================
	// 그리기 기억 칸의 푼 칸 짓기. (DRAW_STATE_COUNT 칸, Renderer3D.createDrawState 를 덮어쓴다)
	//==============================================================================
	/**
	 * @returns { Array<any> } 푼 칸.
	 * @private
	 */
	createDrawState() {
		return new System.Array(DRAW_STATE_COUNT);
	}

	//==============================================================================
	// 그리기 꼴을 푼 칸에 쓰기. (툰 그리기 꼴의 모든 칸, 기본값은 drawMesh 머리말과 같다, Renderer3D.writeDrawEntryState 를 덮어쓴다)
	//==============================================================================
	/**
	 * @param { Array<any> } state - createDrawState 의 칸.
	 * @param { object } options - 그리기 꼴.
	 * @private
	 */
	writeDrawEntryState(state, options) {
		writeDrawState(state, options);
		const material = state[DRAW_STATE_MATERIAL];
		if (material !== null && material.getShader() !== null) {
			writeMeshMaterialState(state, options, material);
		}
		// 가짜 그림자는 바탕에 곱하는 그리기라 비치는 것으로 다루고 그림자를 드리우지 않는다.
		state[DRAW_STATE_IS_HAIR_SHADOW_CASTER] = options.isHairShadowCaster === true;
		state[DRAW_STATE_RECEIVES_HAIR_SHADOW] = options.receivesHairShadow === true;
		state[DRAW_STATE_IS_FAKE_SHADOW] = options.isFakeShadow === true;
		if (state[DRAW_STATE_IS_FAKE_SHADOW]) {
			state[DRAW_STATE_IS_TRANSPARENT] = true;
			state[DRAW_STATE_HAS_OUTLINE] = false;
			state[DRAW_STATE_CASTS_SHADOW] = false;
		}
	}

	//==============================================================================
	// 그리기 꼴을 재질 블록 값으로 풀기. (ToonDrawMaterial 의 float 76, Renderer3D.writeMaterialBlock 을 덮어쓴다)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 칸.
	 * @param { object } options - 그리기 꼴.
	 * @private
	 */
	writeMaterialBlock(values, options) {
		writeMaterialBlockValues(values, options);
		const material = options.material;
		if (material !== undefined && material !== null && material.getShader() !== null) {
			// 셰이더를 든 재질: 그리기 꼴의 공통 칸(틴트, 빛남, UV 옮김, 색 배, 소프트 엣지)은 그대로 두고 나머지를 재질이 쓴다.
			const blendMode = options.blendMode !== undefined ? options.blendMode : material.getBlendMode();
			values[31] *= material.readMeshOpacity();
			values[40] = options.alphaCutoff !== undefined && options.alphaCutoff > 0 ? options.alphaCutoff : material.readMeshAlphaCutoff();
			values[41] = blendMode !== null && blendMode !== ToonBlendMode.alpha ? 1 : 0;
			material.writeMeshMaterialBlock(values);
		}
	}

	//==============================================================================
	// 품질 덜기가 지운 그리기 갈래를 끈 재질 블록. (그 갈래를 아직 가진 몸 프로그램으로 그릴 때, 덜어 낸 변형과 같은 화면)
	// - 갈래를 켜는 값(TOON_MATERIAL_BLOCK_FEATURE_INDICES, 셰이더의 TOON_USES_* 가 읽는 값)만 0 으로 둔 블록을 고른다. 셰이더는 그 갈래를 지운 변형과 같은 셈을 한다.
	// - 재질 블록마다 덜기 비트와 함께 기억한다. (같은 블록을 다시 풀지 않는다, 기억한 블록을 내보냈으면 다시 고른다)
	//==============================================================================
	/**
	 * @param { object } block - readEntryMaterialBlock 의 결과.
	 * @param { number } removedFeatureMask - 끌 그리기 낱말 비트.
	 * @returns { object } 갈래를 끈 재질 블록.
	 * @private
	 */
	readMaskedMaterialBlock(block, removedFeatureMask) {
		const masked = this.#maskedMaterialBlocks.get(block);
		if (masked !== undefined && masked.featureMask === removedFeatureMask && masked.block.buffer !== null) {
			return masked.block;
		}
		const blockCache = this.getMaterialBlockCache();
		blockCache.bits.set(block.bits);
		const values = blockCache.values;
		for (let featureIndex = 0; featureIndex < TOON_MATERIAL_BLOCK_FEATURE_INDICES.length; ++featureIndex) {
			if ((removedFeatureMask & TOON_DRAW_FEATURE_BIT_LIST[featureIndex]) === 0) {
				continue;
			}
			for (const index of TOON_MATERIAL_BLOCK_FEATURE_INDICES[featureIndex]) {
				values[index] = 0;
			}
		}
		const maskedBlock = this.readUniformBlock(blockCache);
		this.#maskedMaterialBlocks.set(block, { featureMask: removedFeatureMask, block: maskedBlock });
		return maskedBlock;
	}

	//==============================================================================
	// 한 프로그램의 기억한 유니폼 값 잊기. (onBeforeDraw 뒤)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 잊을 프로그램.
	 * @private
	 */
	forgetUniformValues(shaderProgram) {
		const slotTable = this.#uniformSlotTable.get(shaderProgram);
		if (slotTable === undefined) {
			return;
		}
		for (const slot of slotTable.values()) {
			slot.serial = 0;
		}
	}

	//==============================================================================
	// float 유니폼 하나 올리기. (uniform1f ~ uniform4f, 같은 값이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { string } uniformName - 유니폼 이름.
	 * @param { number } componentCount - 성분 수. (1 ~ 4)
	 * @param { number } x - 첫 성분.
	 * @param { number } [y] - 둘째 성분.
	 * @param { number } [z] - 셋째 성분.
	 * @param { number } [w] - 넷째 성분.
	 * @private
	 */
	writeUniformFloats(shaderProgram, uniformName, componentCount, x, y = 0, z = 0, w = 0) {
		const slot = this.readUniformSlot(shaderProgram, uniformName);
		const location = slot.location;
		if (location === null) {
			return;
		}
		let values = slot.values;
		if (slot.serial === this.#uniformSerial && isSameNumber(values[0], x) && isSameNumber(values[1], y) && isSameNumber(values[2], z) && isSameNumber(values[3], w)) {
			return;
		}
		if (values === null) {
			values = new System.Float64Array(4);
			slot.values = values;
		}
		values[0] = x;
		values[1] = y;
		values[2] = z;
		values[3] = w;
		slot.serial = this.#uniformSerial;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		switch (componentCount) {
			case 1:
				webGL2RenderingContext.uniform1f(location, x);
				break;
			case 2:
				webGL2RenderingContext.uniform2f(location, x, y);
				break;
			case 3:
				webGL2RenderingContext.uniform3f(location, x, y, z);
				break;
			default:
				webGL2RenderingContext.uniform4f(location, x, y, z, w);
				break;
		}
	}

	//==============================================================================
	// int 유니폼 하나 올리기. (uniform1i, 같은 값이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { string } uniformName - 유니폼 이름.
	 * @param { number } value - 값.
	 * @private
	 */
	writeUniform1i(shaderProgram, uniformName, value) {
		const slot = this.readUniformSlot(shaderProgram, uniformName);
		const location = slot.location;
		if (location === null) {
			return;
		}
		if (slot.serial === this.#uniformSerial && slot.values[0] === value) {
			return;
		}
		if (slot.values === null) {
			slot.values = new System.Float64Array(1);
		}
		slot.values[0] = value;
		slot.serial = this.#uniformSerial;
		this.getWebGL2RenderingContext().uniform1i(location, value);
	}

	//==============================================================================
	// mat4 유니폼이나 그 배열 올리기. (uniformMatrix4fv, 전치 없음, 같은 값이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { string } uniformName - 유니폼 이름.
	 * @param { ArrayLike<number> } elements - 행렬의 수. (16 의 배수)
	 * @private
	 */
	writeUniformMatrix4(shaderProgram, uniformName, elements) {
		const slot = this.readUniformSlot(shaderProgram, uniformName);
		const location = slot.location;
		if (location === null) {
			return;
		}
		const elementCount = elements.length;
		let values = slot.values;
		if (slot.serial === this.#uniformSerial && slot.count === elementCount) {
			let isSame = true;
			for (let index = 0; index < elementCount; ++index) {
				if (!isSameNumber(values[index], elements[index])) {
					isSame = false;
					break;
				}
			}
			if (isSame) {
				return;
			}
		}
		if (values === null || values.length < elementCount) {
			// 길이가 다른 배열(뼈 수가 다른 모형)이 번갈아 와도 다시 만들지 않게 가장 긴 것에 맞춰 둔다.
			values = new System.Float32Array(elementCount);
			slot.values = values;
		}
		values.set(elements);
		slot.count = elementCount;
		slot.serial = this.#uniformSerial;
		this.getWebGL2RenderingContext().uniformMatrix4fv(location, false, elements);
	}

	//==============================================================================
	// 삼각형 범위 그리기. (instanceCount 가 0 이면 보통, 아니면 인스턴스로, 수가 0 이하면 그리지 않는다)
	//==============================================================================
	/**
	 * @param { number } start - 첫 번호 자리.
	 * @param { number } count - 번호 수.
	 * @param { number } instanceCount - 인스턴스 수. (0 이면 보통 그리기)
	 * @param { number } componentType - 번호의 형식. (모형의 bodyIndexComponentType, 바깥선 껍데기는 UNSIGNED_INT)
	 * @private
	 */
	drawElementRange(start, count, instanceCount, componentType) {
		if (count <= 0) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		drawTriangleRange(webGL2RenderingContext, componentType, start, count, instanceCount);
		this.getFrameStatistics().drawCallCount += 1;
		// 프레임 프로파일러의 그리기 수. (꺼져 있으면 깃발 하나만 본다)
		FrameProfiler.countDrawOn(webGL2RenderingContext, count, instanceCount);
	}

	//==============================================================================
	// 그리기 본체. (instanceCount 가 0 이면 보통, 아니면 인스턴스로, instanceBuffer 가 있으면 그 꼴로)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16. (인스턴스면 감기를 가릴 첫 행렬)
	 * @param { number } instanceCount - 인스턴스 수. (0 이면 보통 그리기)
	 * @param { object } options - drawMesh 의 그리기 꼴.
	 * @param { object | null } instanceBuffer - createInstanceBuffer 의 결과. (없으면 null)
	 * @param { number } [parts] - 그릴 것. (DRAW_PART_OUTLINE 바깥선 껍데기, DRAW_PART_BODY 몸, 기본 둘 다, 꼴의 hasOutline, isBodyDrawn 이 false 면 그것도 뺀다)
	 * @param { object | null } [vertexArrays] - 모형 대신 쓸 버텍스 어레이. ({ body, outline }, 자동 인스턴싱의 묶음 자리, 기본 null)
	 */
	drawWithCount(mesh, modelElements, instanceCount, options, instanceBuffer, parts = DRAW_PART_ALL, vertexArrays = null) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const drawBoundsKind = this.#drawBoundsKind;
		this.#drawBoundsKind = DRAW_BOUNDS_UNKNOWN;
		this.#instanceValues = instanceBuffer !== null ? instanceBuffer.uniformValues : null;
		const isProbeBatch = this.#isProbeBatch;
		this.#isProbeBatch = false;
		const textureStreaming = this.readActiveTextureStreaming();
		if (textureStreaming !== null) {
			textureStreaming.setDraw(this.isShadowPass(), drawBoundsKind, mesh, modelElements, instanceCount, instanceBuffer, this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, this.#hasInstanceBufferShift ? this.#instanceBufferShift : null, options.uvTransform);
		}
		const drawEntry = this.readDrawEntry(options);
		const state = drawEntry.state;
		const material = state[DRAW_STATE_MATERIAL];
		const instanceLayout = instanceBuffer !== null ? instanceBuffer.layout : null;
		// 모프 가중치를 쓰는 그리기는 세 정점 셰이더에 모프를 넣은 칸으로 그린다. (아니면 모프를 넣기 전과 같은 칸)
		const morphWeights = readActiveMorphWeights(mesh, state[DRAW_STATE_MORPH_WEIGHTS]);
		// 옛 겉모습의 꼴 없는 그리기는 모프 글을 늘 넣은 프로그램 하나로 그린다.
		this.#isPlainDrawing = this.#directPass !== null && this.isPlainDraw(material);
		const isMorphed = morphWeights !== null || this.#isPlainDrawing;
		// LOD 교차 페이드 그리기(꼴의 lodFade 가 1 보다 작음)는 네 조각 셰이더에 디더를 넣은 칸으로 그린다. (아니면 넣기 전과 같은 칸)
		const lodFade = state[DRAW_STATE_LOD_FADE];
		const isLodFaded = lodFade < 1;
		// 재질이 든 셰이더. (LitMaterial, UnlitMaterial, null 이면 툰, 몸과 그림자 깊이를 그 셰이더로 그리고 바깥선 껍데기는 없다)
		const meshShader = material !== null ? material.getShader() : null;
		// 가짜 그림자는 제 프로그램 하나로 그린다. (몸 프로그램을 짓지 않는다, 그림자 판과 스텐실이 없는 프로브 판에는 그리지 않는다) 앞머리 그림자를 그리는 걸음도 같은 길이다.
		const isFakeShadow = this.#hairShadowDraw !== null || (parts & DRAW_PART_FAKE_SHADOW) !== 0 || (state[DRAW_STATE_IS_FAKE_SHADOW] && (parts & DRAW_PART_BODY) !== 0);
		if (isFakeShadow && (this.isShadowPass() || this.#captureState !== null)) {
			return;
		}
		if (meshShader !== null && (parts & DRAW_PART_BODY) === 0 && !isFakeShadow) {
			return;
		}
		const programSet = meshShader === null && !isFakeShadow ? this.readProgramSet(material, instanceLayout, isMorphed, isLodFaded) : null;
		if (programSet === null && meshShader === null && !isFakeShadow) {
			return;
		}
		// 몸 조각 셰이더 샘플러 한도. (머티리얼 텍스처와 이 그리기가 켠 내장 샘플러를 더해 넘으면 그림자, 바깥선, 몸 모두 건너뛰고 한 번 알린다, readBodyProgramSet)
		let bodyProgramSet = programSet;
		let lightSet = null;
		let featureMask = 0;
		let lightFeatureMask = 0;
		let lightmap = null;
		if (meshShader !== null || isFakeShadow) {
			lightSet = state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : this.#lightSet;
			lightSet.getLightEnvironment().followQualitySettings();
		}
		else if (state[DRAW_STATE_IS_BODY_DRAWN]) {
			lightSet = state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : this.#lightSet;
			lightSet.getLightEnvironment().followQualitySettings(); // 그리기마다 건 빛 묶음의 장면 빛도 점광 수 한도를 따르게. (바뀜 차례 번호가 같으면 아무것도 안 한다)
			featureMask = this.readFeatureMask(state, isMorphed);
			lightmap = instanceCount > 0 ? null : lightSet.getLightEnvironment().readLightmap(options.lightmapIndex);
			lightFeatureMask = this.limitLightmapFeatures(material, featureMask, this.readShadowFeatureMask(featureMask, this.readLightFeatureMask(lightSet, lightmap)));
			bodyProgramSet = this.readBodyProgramSet(programSet, material, featureMask, lightFeatureMask, true);
			if (bodyProgramSet === null) {
				return;
			}
		}
		if (this.#directPass !== null && !this.#directPass.isDepthOnly && meshShader === null && this.#directFirstTexture === undefined) {
			this.#directFirstTexture = this.readFirstUnitTexture(); // 툰 몸은 유닛 0 에 그림자 깊이를 묶는다. (endDirectPass 가 되돌린다)
		}
		const jointMatrices = state[DRAW_STATE_JOINT_MATRICES];
		const isSkinned = mesh.isSkinned && jointMatrices !== null;
		const isInstanced = instanceCount > 0;
		let instancedMode = isInstanced ? 1 : 0;
		let bodyVertexArray = mesh.bodyVertexArray;
		let outlineVertexArray = mesh.outlineVertexArray;
		let instanceOrigin = null;
		if (instanceBuffer !== null) {
			const vertexArrays = this.readInstanceVertexArrays(mesh, instanceBuffer);
			bodyVertexArray = vertexArrays.body;
			outlineVertexArray = vertexArrays.outline;
			instancedMode = instanceLayout.hasMatrix() ? 1 : 2;
			if (instancedMode === 1 && this.#hasInstanceBufferShift) {
				instanceOrigin = this.#instanceBufferShift;
			}
			if (!instanceLayout.hasTint()) {
				webGL2RenderingContext.vertexAttrib4f(TOON_ATTRIBUTE_LOCATIONS.instanceTint, 1, 1, 1, 1);
			}
		}
		if (vertexArrays !== null) {
			bodyVertexArray = vertexArrays.body;
			outlineVertexArray = vertexArrays.outline;
		}
		const indexStart = System.Math.max(0, System.Math.min(mesh.bodyIndexCount, state[DRAW_STATE_INDEX_START]));
		const indexCount = state[DRAW_STATE_INDEX_COUNT] > 0 ? System.Math.min(state[DRAW_STATE_INDEX_COUNT], mesh.bodyIndexCount - indexStart) : mesh.bodyIndexCount - indexStart;
		const outlineIndexStart = System.Math.max(0, System.Math.min(mesh.outlineIndexCount, state[DRAW_STATE_OUTLINE_INDEX_START]));
		const outlineIndexCount = state[DRAW_STATE_OUTLINE_INDEX_COUNT] > 0 ? System.Math.min(state[DRAW_STATE_OUTLINE_INDEX_COUNT], mesh.outlineIndexCount - outlineIndexStart) : mesh.outlineIndexCount - outlineIndexStart;
		const isMirroredDraw = state[DRAW_STATE_IS_MIRRORED] >= 0 ? state[DRAW_STATE_IS_MIRRORED] === 1 : isMirroredMesh(mesh, modelElements);
		const isMirrored = isMirroredDraw !== this.isFrameMirrored();
		this.applyFrontFace(isMirrored ? webGL2RenderingContext.CW : webGL2RenderingContext.CCW);
		const onBeforeDraw = state[DRAW_STATE_ON_BEFORE_DRAW];

		// 디졸브를 켠 그리기인지. (몸, 바깥선, 그림자 깊이가 모두 디졸브 갈래를 넣은 프로그램으로)
		const isDissolved = state[DRAW_STATE_DISSOLVE_AMOUNT] > 0;
		const cullMode = state[DRAW_STATE_CULL_MODE]; // 몸과 그림자 깊이의 면 버리기. (바깥선 껍데기는 늘 뒷면만)

		// 그림자 패스. (몸의 깊이만, alphaCutoff 를 준 그리기는 바탕 텍스처 알파와 틴트 알파로 버리는 알파 시험 그림자 깊이로, 디졸브를 켠 그리기는 녹은 자리를 버리는 깊이로)
		if (this.isShadowPass()) {
			const isAlphaTested = state[DRAW_STATE_ALPHA_CUTOFF] > 0 && (this.#directPass === null || !this.#directPass.isDepthSolid);
			const isUvMoved = isAlphaTested && state[DRAW_STATE_UV_MOTION] !== null;
			const depthVariant = (isAlphaTested ? DEPTH_VARIANT_ALPHA_TEST : 0) | (isDissolved ? DEPTH_VARIANT_DISSOLVE : 0) | (isUvMoved ? DEPTH_VARIANT_UV_MOTION : 0);
			const depthEntry = meshShader !== null ? this.readMeshDepthEntry(meshShader, material, instanceLayout, isMorphed, isLodFaded, isAlphaTested, isDissolved, mesh.hasVertexColor === true) : (depthVariant !== 0 ? this.readDepthVariantEntry(programSet, material, instanceLayout, isMorphed, isLodFaded, depthVariant) : programSet.depth);
			if (depthEntry === null) {
				this.applyFrontFace(webGL2RenderingContext.CCW);
				return;
			}
			depthEntry.program.useProgram();
			this.uploadFrameBlock();
			this.uploadDrawUniforms(depthEntry.program, modelElements, isSkinned, instancedMode, jointMatrices, instanceOrigin, mesh.vertexBuffer === null);
			if (isMorphed) {
				this.uploadMorphUniforms(depthEntry.program, morphWeights !== null ? mesh.morph : null, morphWeights);
			}
			if (isLodFaded) {
				this.writeUniformFloats(depthEntry.program, "lodFade", 1, lodFade);
			}
			if (isAlphaTested) {
				// 재질 블록과 바탕 텍스처. (몸과 같은 블록, 같은 유닛)
				this.bindMaterialBlock(this.readEntryMaterialBlock(drawEntry, options));
				if (meshShader !== null) {
					this.bindMeshTextures(depthEntry.program, meshShader, material, null);
				}
				else {
					this.bindTextureUnit(BASE_COLOR_TEXTURE_UNIT, state[DRAW_STATE_BASE_COLOR_TEXTURE]);
				}
			}
			if (isDissolved) {
				this.uploadDissolveUniforms(depthEntry.program, state, options);
			}
			if (isUvMoved) {
				this.uploadUvMotionUniforms(depthEntry.program, state[DRAW_STATE_UV_MOTION]);
			}
			// 면 버리기는 몸과 같다. (양면이면 뒷면도 드리운다, 툰의 back 은 패스의 상태 그대로)
			const isCullModeApplied = meshShader !== null || cullMode !== CullMode.back;
			if (isCullModeApplied) {
				this.applyDrawCullMode(cullMode);
			}
			if (onBeforeDraw !== null) {
				onBeforeDraw(depthEntry.program, webGL2RenderingContext, ToonProgramKind.depth);
				this.forgetUniformValues(depthEntry.program);
			}
			this.applyVertexArray(bodyVertexArray);
			this.drawElementRange(indexStart, indexCount, instanceCount, mesh.bodyIndexComponentType);
			if (isCullModeApplied) {
				this.releaseDrawCullMode(cullMode);
			}
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}

		if (isFakeShadow) {
			this.drawFakeShadow({ mesh: mesh, modelElements: modelElements, instanceCount: instanceCount, instanceLayout: instanceLayout, instancedMode: instancedMode, instanceOrigin: instanceOrigin, isSkinned: isSkinned, jointMatrices: jointMatrices, morphWeights: morphWeights, lodFade: lodFade, vertexArray: bodyVertexArray, indexStart: indexStart, indexCount: indexCount }, lightSet, drawEntry, options);
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}

		const alpha = state[DRAW_STATE_ALPHA];
		const blendMode = state[DRAW_STATE_BLEND_MODE];
		const hasOutline = (parts & DRAW_PART_OUTLINE) !== 0 && state[DRAW_STATE_HAS_OUTLINE] && outlineVertexArray !== null && !this.#isBackfaceCapture;
		const isTransparent = state[DRAW_STATE_IS_TRANSPARENT] && this.#directPass === null; // 부르는 쪽의 상태로 그리는 패스는 섞기도 부르는 쪽 것이다.
		const premultipliedOutput = state[DRAW_STATE_PREMULTIPLIED_OUTPUT];
		if (isTransparent && this.#isBackfaceCapture) {
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}
		if (isTransparent) {
			// 알파 칸은 덮은 정도(미리 곱한 알파의 over)로 쌓는다. (유니티 Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha 와 같다)
			// 캔버스(알파 없음)에는 색이 같고, 투명하게 비운 판(ToonView3D 렌더 스케일, 투명도 층)에 그려 얹을 때 아래가 맞게 비친다.
			// 더하기는 덮지 않으므로 알파를 바꾸지 않는다.
			webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
			if (blendMode === ToonBlendMode.additive) {
				webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE, webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE);
			}
			else if (blendMode === ToonBlendMode.premultiplied) {
				webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
			}
			else {
				webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.SRC_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA, webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
			}
		}

		// 바깥선. (껍데기의 뒷면만)
		if (hasOutline) {
			// 바깥선 갈래를 켠 그리기는 그 갈래만 넣은 바깥선 프로그램으로. (꼭짓점 깊이 밀기는 껍데기 깊이 밀기 버퍼가 있는 모형만)
			const outlineFeatureMask = this.readOutlineFeatureMask(state, mesh);
			const outlineEntry = outlineFeatureMask !== 0 ? this.readOutlineVariantEntry(programSet, material, instanceLayout, isMorphed, isLodFaded, outlineFeatureMask) : programSet.outline;
			const outlineProgram = outlineEntry.program;
			outlineProgram.useProgram();
			this.uploadFrameBlock();
			this.uploadDrawUniforms(outlineProgram, modelElements, isSkinned, instancedMode, jointMatrices, instanceOrigin, mesh.vertexBuffer === null);
			if (isMorphed) {
				this.uploadMorphUniforms(outlineProgram, mesh.outlineMorph, morphWeights);
			}
			if (isLodFaded) {
				this.writeUniformFloats(outlineProgram, "lodFade", 1, lodFade);
			}
			if (isDissolved) {
				this.uploadDissolveUniforms(outlineProgram, state, options);
			}
			if ((outlineFeatureMask & TOON_OUTLINE_FEATURE_UV_MOTION) !== 0) {
				this.uploadUvMotionUniforms(outlineProgram, state[DRAW_STATE_UV_MOTION]);
			}
			// 선 값은 블록 하나로. (몸의 재질 블록과 같은 꼴)
			const outlineBlocks = this.#outlineBlocks;
			const outlineLightSet = state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : this.#lightSet;
			const outlineLightVersion = outlineLightSet.getVersion();
			if (drawEntry.outlineBlock === null || drawEntry.outlineBlock.buffer === null || drawEntry.outlineColor !== this.#outlineColor || drawEntry.outlineLightSet !== outlineLightSet || drawEntry.outlineLightVersion !== outlineLightVersion) {
				const outlineColor = state[DRAW_STATE_OUTLINE_COLOR] !== null ? state[DRAW_STATE_OUTLINE_COLOR] : this.#outlineColor;
				const outlineLightColor = readOutlineLightColorWithUsage(outlineLightSet.getLightEnvironment().getSunColor(), outlineLightSet.getLightResponse().getLightColorUsageAmount().outline);
				const outlineValues = outlineBlocks.values;
				outlineValues[0] = outlineColor[0];
				outlineValues[1] = outlineColor[1];
				outlineValues[2] = outlineColor[2];
				outlineValues[3] = outlineColor.length > 3 ? outlineColor[3] : 1;
				outlineValues[4] = outlineLightColor[0];
				outlineValues[5] = outlineLightColor[1];
				outlineValues[6] = outlineLightColor[2];
				outlineValues[7] = state[DRAW_STATE_OUTLINE_WIDTH_SCALE];
				outlineValues[8] = state[DRAW_STATE_OUTLINE_OFFSET_Z];
				outlineValues[9] = alpha;
				outlineValues[10] = premultipliedOutput;
				outlineValues[11] = 0;
				// 바깥선 갈래 칸. (텍스처 좌표 옮김과 틴트는 텍스처나 바탕색 갈래를 쓰는 그리기만 그 값, 아니면 기본값이라 블록이 갈리지 않는다)
				const isOutlineSurfaceRead = (state[DRAW_STATE_OUTLINE_FEATURE_BITS] & ~TOON_OUTLINE_FEATURE_DISSOLVE) !== 0;
				const outlineUvTransform = isOutlineSurfaceRead && options.uvTransform !== undefined ? options.uvTransform : IDENTITY_UV_TRANSFORM;
				const outlineTintColor = isOutlineSurfaceRead && options.tintColor !== undefined ? options.tintColor : WHITE_COLOR;
				outlineValues[12] = state[DRAW_STATE_OUTLINE_VERTEX_DEPTH_SCALE];
				outlineValues[13] = state[DRAW_STATE_OUTLINE_BASE_COLOR_BLEND];
				outlineValues[14] = state[DRAW_STATE_OUTLINE_BASE_COLOR_MODE] === ToonOutlineBaseColorMode.replace ? 1 : 0;
				outlineValues[15] = state[DRAW_STATE_OUTLINE_BASE_COLOR_SCALE];
				outlineValues[16] = outlineUvTransform[0];
				outlineValues[17] = outlineUvTransform[1];
				outlineValues[18] = outlineUvTransform[2];
				outlineValues[19] = outlineUvTransform[3];
				outlineValues[20] = outlineTintColor[0];
				outlineValues[21] = outlineTintColor[1];
				outlineValues[22] = outlineTintColor[2];
				outlineValues[23] = isOutlineSurfaceRead && options.tintAmount !== undefined && options.tintAmount !== null ? System.Math.max(0, System.Math.min(1, options.tintAmount)) : -1;
				drawEntry.outlineBlock = this.readUniformBlock(outlineBlocks);
				drawEntry.outlineColor = this.#outlineColor;
				drawEntry.outlineLightSet = outlineLightSet;
				drawEntry.outlineLightVersion = outlineLightVersion;
			}
			this.bindBlock(outlineBlocks, drawEntry.outlineBlock);
			if ((outlineFeatureMask & TOON_OUTLINE_FEATURE_WIDTH_TEXTURE) !== 0) {
				this.bindTextureUnit(OUTLINE_WIDTH_TEXTURE_UNIT, state[DRAW_STATE_OUTLINE_WIDTH_TEXTURE]);
			}
			if ((outlineFeatureMask & TOON_OUTLINE_FEATURE_COLOR_TEXTURE) !== 0) {
				this.bindTextureUnit(OUTLINE_COLOR_TEXTURE_UNIT, state[DRAW_STATE_OUTLINE_COLOR_TEXTURE]);
			}
			// 껍데기 꼭짓점 색이 없는 모형의 바탕색 섞기는 흰색으로 읽게. (그 어트리뷰트가 꺼진 버텍스 어레이에만 걸리는 기본값, 그린 뒤 처음 값 검정으로 돌린다)
			const isBaseColorBlended = (outlineFeatureMask & TOON_OUTLINE_FEATURE_BASE_COLOR) !== 0;
			const isOutlineColorDefaulted = isBaseColorBlended && (mesh.outlineColorBuffer === undefined || mesh.outlineColorBuffer === null) && (mesh.outlineColorSource === undefined || mesh.outlineColorSource === null);
			if (isBaseColorBlended) {
				this.bindTextureUnit(BASE_COLOR_TEXTURE_UNIT, state[DRAW_STATE_BASE_COLOR_TEXTURE]);
			}
			if (isOutlineColorDefaulted) {
				webGL2RenderingContext.vertexAttrib4f(TOON_ATTRIBUTE_LOCATIONS.vertexColor, 1, 1, 1, 1);
			}
			if (onBeforeDraw !== null) {
				onBeforeDraw(outlineProgram, webGL2RenderingContext, ToonProgramKind.outline);
				this.forgetUniformValues(outlineProgram);
			}
			this.applyCullFace(webGL2RenderingContext.FRONT);
			this.applyVertexArray(outlineVertexArray);
			if (isBaseColorBlended) {
				this.applyOutlineColor(mesh, outlineVertexArray);
			}
			const appliedRenderState = this.applyDrawStateRenderState(state);
			this.drawElementRange(outlineIndexStart, outlineIndexCount, instanceCount, webGL2RenderingContext.UNSIGNED_INT);
			this.releaseDrawRenderState(appliedRenderState);
			if (isOutlineColorDefaulted) {
				webGL2RenderingContext.vertexAttrib4f(TOON_ATTRIBUTE_LOCATIONS.vertexColor, 0, 0, 0, 1);
			}
		}
		if ((parts & DRAW_PART_BODY) === 0 || !state[DRAW_STATE_IS_BODY_DRAWN]) {
			if (isTransparent) {
				webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
			}
			this.applyCullFace(webGL2RenderingContext.BACK);
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}

		// 셰이더를 든 재질의 몸.
		if (meshShader !== null) {
			const meshDraw = { mesh: mesh, modelElements: modelElements, instanceCount: instanceCount, instanceBuffer: instanceBuffer, instanceLayout: instanceLayout, instancedMode: instancedMode, instanceOrigin: instanceOrigin, isSkinned: isSkinned, jointMatrices: jointMatrices, morphWeights: morphWeights, lodFade: lodFade, vertexArray: bodyVertexArray, indexStart: indexStart, indexCount: indexCount, drawBoundsKind: drawBoundsKind, isProbeBatch: isProbeBatch, batch: vertexArrays };
			this.drawMeshMaterialBody(meshShader, material, lightSet, drawEntry, options, meshDraw);
			if (isTransparent) {
				webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
			}
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}

		// 몸.
		const isPointLightListed = this.isPointLightListedDraw(lightSet, lightFeatureMask);
		const solidEntry = this.readSolidVariant(bodyProgramSet, material, instanceLayout, featureMask, lightFeatureMask, isPointLightListed);
		if (solidEntry === null) {
			if (isTransparent) {
				webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
			}
			this.applyCullFace(webGL2RenderingContext.BACK);
			this.applyFrontFace(webGL2RenderingContext.CCW);
			return;
		}
		const solidProgram = solidEntry.program;
		solidProgram.useProgram();
		this.uploadFrameBlock();
		// 품질 덜기가 지운 갈래를 이 몸 프로그램이 아직 가졌으면 그 갈래의 값을 기여가 없게 올린다. (짓는 동안 대신 그리는 모든 갈래를 켠 기본 몸과 점광을 넓힌 변형, 덜어 낸 변형과 같은 화면)
		const removedLightMask = this.#qualityLightFeatureMask & (solidEntry.lightFeatureMask !== undefined ? solidEntry.lightFeatureMask : TOON_LIGHT_FEATURE_ALL);
		const removedDrawMask = this.#qualityDrawFeatureMask & (solidEntry.featureMask !== undefined ? solidEntry.featureMask : TOON_DRAW_FEATURE_ALL);
		const receivedLightMask = solidEntry.lightFeatureMask !== undefined ? solidEntry.lightFeatureMask : 0; // 이 몸 프로그램이 가진 바탕빛 갈래. (짓는 동안 대신 그리는 기본 몸은 구운 것을 받지 않는다)
		const isBakedReceived = (receivedLightMask & TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE) !== 0 || ((receivedLightMask & TOON_LIGHT_FEATURE_LIGHT_PROBE_DIFFUSE) !== 0 && lightSet.getLightEnvironment().getLightProbes().hasBakedLights());
		const bakedLightMask = isBakedReceived ? lightSet.getLightEnvironment().readBakedLightMask() : 0;
		this.uploadLightUniforms(solidEntry, lightSet, removedLightMask, bakedLightMask);
		if (isPointLightListed) {
			this.applyDrawPointLights(solidEntry, lightSet.getLightEnvironment(), { mesh: mesh, modelElements: modelElements, instanceCount: instanceCount, instanceBuffer: instanceBuffer, drawBoundsKind: drawBoundsKind, material: material, isCulled: state[DRAW_STATE_IS_CULLED], vertexArray: bodyVertexArray, batch: vertexArrays }, bakedLightMask, readRemovedPointParts(removedLightMask));
		}
		else {
			const pointLightCulledMask = this.readPointLightCulledMask(lightSet.getLightEnvironment(), drawBoundsKind, mesh, modelElements, instanceCount, instanceBuffer, material, state[DRAW_STATE_IS_CULLED], this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, this.#hasInstanceBufferShift ? this.#instanceBufferShift : null);
			if (pointLightCulledMask !== 0) {
				this.getFrameStatistics().culledPointLightCount += readBitCount(pointLightCulledMask);
			}
			this.writeUniform1i(solidProgram, "pointLightCulledMask", pointLightCulledMask | (bakedLightMask & BAKED_POINT_LIGHT_MASK));
		}
		this.uploadDrawUniforms(solidProgram, modelElements, isSkinned, instancedMode, jointMatrices, instanceOrigin, mesh.vertexBuffer === null);
		if (isMorphed) {
			this.uploadMorphUniforms(solidProgram, mesh.morph, morphWeights);
		}
		if (isLodFaded) {
			this.writeUniformFloats(solidProgram, "lodFade", 1, lodFade);
		}
		// 꼭짓점 그늘, 해 방향 덮기, 램프 줄, 반사 램프 좌표 옮김은 그 갈래를 켠 몸만 기본 블록 유니폼으로 그리기마다 올린다. (재질 블록에 빈 칸이 없어서다, 같은 값이면 건너뛴다)
		if ((featureMask & TOON_DRAW_FEATURE_VERTEX_SHADE) !== 0) {
			this.writeUniformFloats(solidProgram, "vertexShadeSettings", 4, state[DRAW_STATE_VERTEX_SHADE_OFFSET_CHANNEL], state[DRAW_STATE_VERTEX_SHADE_OFFSET_SCALE], state[DRAW_STATE_VERTEX_DIFFUSE_CHANNEL], state[DRAW_STATE_VERTEX_DIFFUSE_STRENGTH]);
		}
		if ((featureMask & TOON_DRAW_FEATURE_SUN_OVERRIDE) !== 0) {
			const sunDirection = writeSunOverrideDirection(state[DRAW_STATE_SUN_DIRECTION_OVERRIDE], state[DRAW_STATE_SUN_DIRECTION_SPACE], state[DRAW_STATE_SUN_DIRECTION_BLEND], modelElements, this.readViewRotationElements(), lightSet.getLightEnvironment().getSunDirection(), SUN_OVERRIDE_DIRECTION);
			this.writeUniformFloats(solidProgram, "sunDirectionOverride", 3, sunDirection[0], sunDirection[1], sunDirection[2]);
		}
		const solidLightFeatureMask = solidEntry.lightFeatureMask !== undefined ? solidEntry.lightFeatureMask : 0;
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_LIGHT_PROBE_DIFFUSE) !== 0) {
			this.writeDrawSphere(PROBE_SPHERE, { mesh: mesh, modelElements: modelElements, instanceCount: instanceCount, instanceBuffer: instanceBuffer, drawBoundsKind: drawBoundsKind }, options.probeAnchor, this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, this.#hasInstanceBufferShift ? this.#instanceBufferShift : null, isProbeBatch);
			this.applyDirectProbeSphere();
			this.uploadLightProbes(solidProgram, lightSet);
		}
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_LIGHTMAP_DIFFUSE) !== 0) {
			this.uploadLightmap(solidProgram, lightmap, options.lightmapScaleOffset, 1, (solidLightFeatureMask & TOON_LIGHT_FEATURE_LIGHTMAP_DIRECTION) !== 0);
		}
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_ENVIRONMENT_DIFFUSE) !== 0) {
			this.bindEnvironment(lightSet.getLightEnvironment(), false);
		}
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_AMBIENT_OCCLUSION_COLOR) !== 0) {
			this.uploadAmbientOcclusionColor(solidProgram);
		}
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_RAMP_ROWS) !== 0) {
			this.writeUniformFloats(solidProgram, "rampRow", 1, state[DRAW_STATE_RAMP_ROW]);
		}
		if ((solidLightFeatureMask & TOON_LIGHT_FEATURE_SPECULAR_RAMP) !== 0) {
			this.writeUniformFloats(solidProgram, "specularRampOffsetStrength", 1, state[DRAW_STATE_SPECULAR_RAMP_OFFSET_STRENGTH]);
		}
		// 매트캡 꼴과 매트캡 전용 노멀 맵도 그 갈래를 켠 몸만 올린다. (돌림은 cos, sin 으로, UV 배는 1 / 배로)
		if ((featureMask & TOON_DRAW_FEATURE_MATCAP_TRANSFORM) !== 0) {
			const matcapUvRotation = state[DRAW_STATE_MATCAP_UV_ROTATION];
			this.writeUniformFloats(solidProgram, "matcapShape", 4, state[DRAW_STATE_MATCAP_BLUR], 1 / state[DRAW_STATE_MATCAP_UV_SCALE], System.Math.cos(matcapUvRotation), System.Math.sin(matcapUvRotation));
			this.writeUniformFloats(solidProgram, "matcapOptions", 2, state[DRAW_STATE_IS_MATCAP_ROLL_STABILIZED] ? 1 : 0, state[DRAW_STATE_IS_MATCAP_MASK_INVERTED] ? 1 : 0);
		}
		if ((featureMask & TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE) !== 0) {
			const matcapNormalUvTransform = state[DRAW_STATE_MATCAP_NORMAL_UV_TRANSFORM];
			this.writeUniformFloats(solidProgram, "matcapNormalScale", 1, state[DRAW_STATE_MATCAP_NORMAL_SCALE]);
			this.writeUniformFloats(solidProgram, "matcapNormalUvTransform", 4, matcapNormalUvTransform[0], matcapNormalUvTransform[1], matcapNormalUvTransform[2], matcapNormalUvTransform[3]);
			this.writeUniformFloats(solidProgram, "isMatcapNormalTwoChannel", 1, isTwoChannelTexture(state[DRAW_STATE_MATCAP_NORMAL_TEXTURE]) ? 1 : 0);
		}
		// 해칭, 시차, 빛남 애니메이션도 그 갈래를 켠 몸만 올린다. (시간 색은 속도가 0 이면 흰색으로 올려 곱이 1 이 된다)
		if ((featureMask & TOON_DRAW_FEATURE_HATCHING) !== 0) {
			const hatchingLevels = state[DRAW_STATE_HATCHING_LEVELS];
			this.writeUniformFloats(solidProgram, "hatchingLevels", 4, hatchingLevels[0], hatchingLevels[1], hatchingLevels[2], hatchingLevels[3]);
			this.writeUniformFloats(solidProgram, "hatchingSettings", 2, state[DRAW_STATE_HATCHING_SCALE], state[DRAW_STATE_HATCHING_STRENGTH]);
		}
		if ((featureMask & TOON_DRAW_FEATURE_PARALLAX) !== 0) {
			this.writeUniformFloats(solidProgram, "parallaxSettings", 3, state[DRAW_STATE_PARALLAX_SCALE], state[DRAW_STATE_PARALLAX_OFFSET], state[DRAW_STATE_IS_PARALLAX_HEIGHT_FROM_CONTROL] ? 1 : 0);
		}
		if ((featureMask & TOON_DRAW_FEATURE_EMISSION_ANIMATION) !== 0) {
			const emissionScroll = state[DRAW_STATE_EMISSION_SCROLL];
			const emissionColorShiftSpeed = state[DRAW_STATE_EMISSION_COLOR_SHIFT_SPEED];
			const emissionColorShift = emissionColorShiftSpeed !== 0 ? state[DRAW_STATE_EMISSION_COLOR_SHIFT] : WHITE_COLOR;
			const emissionViewShift = state[DRAW_STATE_EMISSION_VIEW_SHIFT];
			this.writeUniformFloats(solidProgram, "emissionAnimation", 4, emissionScroll[0], emissionScroll[1], state[DRAW_STATE_EMISSION_ROTATION_SPEED], state[DRAW_STATE_IS_EMISSION_PING_PONG] ? 1 : 0);
			this.writeUniformFloats(solidProgram, "emissionColorShift", 4, emissionColorShift[0], emissionColorShift[1], emissionColorShift[2], emissionColorShiftSpeed);
			this.writeUniformFloats(solidProgram, "emissionViewShift", 4, emissionViewShift[0], emissionViewShift[1], emissionViewShift[2], state[DRAW_STATE_EMISSION_VIEW_SHIFT_AMOUNT]);
		}
		if (isDissolved) {
			this.uploadDissolveUniforms(solidProgram, state, options);
		}
		if ((featureMask & TOON_DRAW_FEATURE_UV_MOTION) !== 0) {
			this.uploadUvMotionUniforms(solidProgram, state[DRAW_STATE_UV_MOTION]);
		}
		if ((featureMask & (TOON_DRAW_FEATURE_CHARACTER_SHADOW | TOON_DRAW_FEATURE_SHADOW_EXTINCTION)) !== 0) {
			this.uploadShadowRegionUniforms(solidProgram, state[DRAW_STATE_RECEIVES_CHARACTER_SHADOW], state[DRAW_STATE_SHADOW_EXTINCTION]);
		}
		// 재질 값은 블록 하나로. (값이 같은 블록은 하나, 그리기마다 bindBufferBase 하나, 내보낸 블록이면 다시 푼다)
		const materialBlock = this.readEntryMaterialBlock(drawEntry, options);
		this.bindMaterialBlock(removedDrawMask !== 0 ? this.readMaskedMaterialBlock(materialBlock, removedDrawMask) : materialBlock);
		const baseColorTexture = state[DRAW_STATE_BASE_COLOR_TEXTURE];
		const emissiveTexture = state[DRAW_STATE_EMISSIVE_TEXTURE];
		const decalTexture = state[DRAW_STATE_DECAL_TEXTURE];
		const matcapTexture = state[DRAW_STATE_MATCAP_TEXTURE];
		const angelRingTexture = state[DRAW_STATE_ANGEL_RING_TEXTURE];
		const shadowInput = this.readActiveShadowInput();
		this.bindTexture2D(SHADOW_TEXTURE_UNIT, shadowInput !== null ? shadowInput.depthTexture : this.#emptyShadowTexture);
		this.bindTextureUnit(BASE_COLOR_TEXTURE_UNIT, baseColorTexture);
		this.bindTextureUnit(EMISSIVE_TEXTURE_UNIT, emissiveTexture);
		this.bindTextureUnit(DECAL_TEXTURE_UNIT, decalTexture);
		this.bindTextureUnit(RAMP_TEXTURE_UNIT, lightSet.getLightResponse().getRampTexture());
		this.bindTextureUnit(MATCAP_TEXTURE_UNIT, matcapTexture);
		this.bindTextureUnit(ANGEL_RING_TEXTURE_UNIT, angelRingTexture);
		this.bindTextureUnit(NORMAL_TEXTURE_UNIT, state[DRAW_STATE_NORMAL_TEXTURE]);
		this.bindTextureUnit(MASK_TEXTURE_UNIT, state[DRAW_STATE_MASK_TEXTURE]);
		this.bindTextureUnit(SHADE_COLOR_TEXTURE_UNIT, state[DRAW_STATE_SHADE_COLOR_TEXTURE]);
		this.bindTextureUnit(FACE_SHADOW_TEXTURE_UNIT, state[DRAW_STATE_FACE_SHADOW_TEXTURE]);
		this.bindTextureUnit(CONTROL_TEXTURE_UNIT, state[DRAW_STATE_CONTROL_TEXTURE]);
		if ((featureMask & TOON_DRAW_FEATURE_MATCAP_NORMAL_TEXTURE) !== 0) {
			this.bindTextureUnit(MATCAP_NORMAL_TEXTURE_UNIT, state[DRAW_STATE_MATCAP_NORMAL_TEXTURE]);
		}
		if ((featureMask & TOON_DRAW_FEATURE_HATCHING) !== 0) {
			this.bindTextureUnit(HATCHING_TEXTURE_UNIT, state[DRAW_STATE_HATCHING_TEXTURE]);
		}
		const localShadowInput = this.readActiveLocalShadowInput();
		this.bindTexture2D(LOCAL_SHADOW_TEXTURE_UNIT, localShadowInput !== null ? localShadowInput.depthTexture : this.#emptyShadowTexture);
		if (this.#ambientOcclusionInput !== null) {
			this.bindTexture2D(AMBIENT_OCCLUSION_TEXTURE_UNIT, this.#ambientOcclusionInput.texture);
		}
		if (state[DRAW_STATE_TEXTURES] !== null) {
			let unit = FIRST_MATERIAL_TEXTURE_UNIT;
			for (const [uniformName, texture] of System.Object.entries(state[DRAW_STATE_TEXTURES])) {
				if (unit >= FIRST_MATERIAL_TEXTURE_UNIT + TOON_MAXIMUM_MATERIAL_TEXTURES) {
					break;
				}
				this.bindTextureUnit(unit, texture);
				this.writeUniform1i(solidProgram, uniformName, unit);
				unit += 1;
			}
		}
		// 고른 유닛은 그리기마다 0 으로 되돌리지 않는다. (다음 그리기가 같은 유닛만 바꾸면 activeTexture 없이 bindTexture 하나로, 프레임 끝에 restoreState 가 돌린다)
		if (onBeforeDraw !== null) {
			// 확장 콜백에는 지금까지처럼 유닛 0 을 고른 채 넘긴다.
			this.applyActiveTexture(webGL2RenderingContext.TEXTURE0);
			onBeforeDraw(solidProgram, webGL2RenderingContext, ToonProgramKind.solid);
			this.forgetUniformValues(solidProgram);
		}
		if ((featureMask & TOON_DRAW_FEATURE_SURFACE_COVERAGE) !== 0) {
			this.writeUniformFloats(solidProgram, "textureAlphaIgnored", 1, state[DRAW_STATE_IS_ALPHA_IGNORED] ? 1 : 0);
		}
		this.applyDrawCullMode(cullMode);
		this.applyVertexArray(bodyVertexArray);
		// PCSS 와 그림자 꿰뚫음 몸은 해 그림자 유닛을 비교를 끈 샘플러 객체로 읽고, 그린 뒤 바로 풀어 다른 프로그램의 비교 읽기를 지킨다.
		const isShadowDepthRead = solidEntry.isShadowDepthRead === true;
		if (isShadowDepthRead) {
			this.bindShadowDepthSampler(true);
		}
		const appliedRenderState = this.applyDrawStateRenderState(state);
		this.drawElementRange(indexStart, indexCount, instanceCount, mesh.bodyIndexComponentType);
		this.releaseDrawRenderState(appliedRenderState);
		if (isShadowDepthRead) {
			this.bindShadowDepthSampler(false);
		}
		this.releaseDrawCullMode(cullMode);
		if (isTransparent) {
			webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		}
		this.applyFrontFace(webGL2RenderingContext.CCW);
	}

	//==============================================================================
	// 머리카락 깊이 판 꺼내기. (처음 부를 때 짓는다, 크기는 그리기 줄이 맞춘다)
	//==============================================================================
	/**
	 * @returns { HairShadowTarget } 판.
	 * @private
	 */
	readHairShadowTarget() {
		if (this.#hairShadowTarget === null) {
			this.#hairShadowTarget = new HairShadowTarget(this.getWebGL2RenderingContext());
		}
		return this.#hairShadowTarget;
	}

	//==============================================================================
	// 앞머리 그림자의 한 걸음 시작. (프레임 안에서, 끝은 endHairShadowDraws, 그 사이 drawMesh 형제들은 몸과 바깥선 대신 그 걸음을 그린다)
	//==============================================================================
	/**
	 * @param { object } hairShadowDraw - { kind (HAIR_SHADOW_DRAW_COVER, MARK, CAST), color ([r, g, b] sRGB, 세기를 섞은 것), rect ([왼쪽, 아래, 1 / 너비, 1 / 높이], 그리는 영역의 픽셀), offset ([오른쪽, 위쪽] 픽셀), softness (픽셀), clipShift ([오른쪽, 위쪽], 뷰포트가 2) }
	 * @private
	 */
	beginHairShadowDraws(hairShadowDraw) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.#hairShadowDraw = hairShadowDraw;
		if (hairShadowDraw.kind === HAIR_SHADOW_DRAW_CAST) {
			this.applyClipShift(hairShadowDraw.clipShift[0], hairShadowDraw.clipShift[1]);
			return;
		}
		webGL2RenderingContext.enable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
		webGL2RenderingContext.polygonOffset(HAIR_SHADOW_POLYGON_OFFSET_FACTOR, HAIR_SHADOW_POLYGON_OFFSET_UNITS);
		if (hairShadowDraw.kind === HAIR_SHADOW_DRAW_MARK) {
			webGL2RenderingContext.colorMask(false, false, false, false);
		}
	}

	//==============================================================================
	// 앞머리 그림자의 한 걸음 끝.
	//==============================================================================
	/**
	 * @private
	 */
	endHairShadowDraws() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const kind = this.#hairShadowDraw.kind;
		this.#hairShadowDraw = null;
		if (kind === HAIR_SHADOW_DRAW_CAST) {
			this.releaseClipShift();
			return;
		}
		webGL2RenderingContext.polygonOffset(0, 0);
		webGL2RenderingContext.disable(webGL2RenderingContext.POLYGON_OFFSET_FILL);
		if (kind === HAIR_SHADOW_DRAW_MARK) {
			webGL2RenderingContext.colorMask(true, true, true, true);
		}
	}

	//==============================================================================
	// 가짜 그림자 그리기. (drawWithCount 가 버텍스 어레이와 감김을 정한 뒤 부른다, 셈은 클래스 머리말의 isFakeShadow)
	// - 앞머리 그림자의 걸음도 여기서 그린다. 메시 길은 가짜 그림자 프로그램을 밀지 않고 쓰고(화면에서 미는 것은 프레임의 보기 투영이 한다), 화면 공간 길은 제 프로그램으로 덮는다.
	//==============================================================================
	/**
	 * @param { object } meshDraw - 그릴 것. (모형, 행렬, 인스턴스, 뼈대, 모프, 번호 범위)
	 * @param { ToonLightSet } lightSet - 빛 묶음. (해 방향)
	 * @param { object } drawEntry - 그리기 기억 칸.
	 * @param { object } options - 그리기 꼴.
	 * @private
	 */
	drawFakeShadow(meshDraw, lightSet, drawEntry, options) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const state = drawEntry.state;
		const isMorphed = meshDraw.morphWeights !== null;
		const isLodFaded = meshDraw.lodFade < 1;
		const shadowVariant = readFakeShadowVariant(state);
		const isDissolved = (shadowVariant & DEPTH_VARIANT_DISSOLVE) !== 0;
		const hairShadowDraw = this.#hairShadowDraw;
		const isCovering = hairShadowDraw !== null && hairShadowDraw.kind === HAIR_SHADOW_DRAW_COVER;
		// 셰이더를 든 재질. (정점 조각과 알파 시험은 재질의 것)
		const meshMaterial = state[DRAW_STATE_MATERIAL] !== null && state[DRAW_STATE_MATERIAL].getShader() !== null ? state[DRAW_STATE_MATERIAL] : null;
		const entry = this.readFakeShadowEntry(state[DRAW_STATE_MATERIAL], meshDraw.instanceLayout, isMorphed, isLodFaded, shadowVariant, isCovering ? ShaderPass.hairShadow : ShaderPass.fakeShadow, meshDraw.mesh.hasVertexColor === true);
		if (entry === null) {
			return;
		}
		const shaderProgram = entry.program;
		shaderProgram.useProgram();
		this.uploadFrameBlock();
		this.uploadDrawUniforms(shaderProgram, meshDraw.modelElements, meshDraw.isSkinned, meshDraw.instancedMode, meshDraw.jointMatrices, meshDraw.instanceOrigin, meshDraw.mesh.vertexBuffer === null);
		if (isMorphed) {
			this.uploadMorphUniforms(shaderProgram, meshDraw.mesh.morph, meshDraw.morphWeights);
		}
		if (isLodFaded) {
			this.writeUniformFloats(shaderProgram, "lodFade", 1, meshDraw.lodFade);
		}
		if ((shadowVariant & DEPTH_VARIANT_ALPHA_TEST) !== 0) {
			this.bindMaterialBlock(this.readEntryMaterialBlock(drawEntry, options));
			if (meshMaterial !== null) {
				this.bindMeshTextures(shaderProgram, meshMaterial.getShader(), meshMaterial, null);
			}
			else {
				this.bindTextureUnit(BASE_COLOR_TEXTURE_UNIT, state[DRAW_STATE_BASE_COLOR_TEXTURE]);
			}
		}
		if (isDissolved) {
			// 곱하는 색은 옅어지지 않으니 불투명한 그리기처럼 남김 0.5 에서 끊는다.
			this.uploadDissolveUniforms(shaderProgram, state, options, false);
		}
		if ((shadowVariant & DEPTH_VARIANT_UV_MOTION) !== 0) {
			this.uploadUvMotionUniforms(shaderProgram, state[DRAW_STATE_UV_MOTION]);
		}
		if (hairShadowDraw !== null) {
			this.uploadHairShadowUniforms(shaderProgram, hairShadowDraw);
		}
		else {
			this.uploadFakeShadowUniforms(shaderProgram, meshDraw.modelElements, lightSet, state, options);
		}
		const onBeforeDraw = state[DRAW_STATE_ON_BEFORE_DRAW];
		if (onBeforeDraw !== null) {
			this.applyActiveTexture(webGL2RenderingContext.TEXTURE0);
			onBeforeDraw(shaderProgram, webGL2RenderingContext, isCovering ? ToonProgramKind.hairShadow : ToonProgramKind.fakeShadow);
			this.forgetUniformValues(shaderProgram);
		}
		// 바탕색에 곱한다. (알파는 그대로)
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFuncSeparate(webGL2RenderingContext.DST_COLOR, webGL2RenderingContext.ZERO, webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE);
		// 면 버리기는 몸과 같다.
		this.applyDrawCullMode(state[DRAW_STATE_CULL_MODE]);
		this.applyVertexArray(meshDraw.vertexArray);
		let stencilOperationBits = 0;
		let stencilValueBits = 0;
		let depthCompareIndex = COMPARE_FUNCTION_LESS_EQUAL_INDEX;
		if (hairShadowDraw === null) {
			const stencilState = options.stencilState instanceof StencilState ? options.stencilState : null;
			const givenCompareIndex = readCompareFunctionIndex(options.depthCompare);
			stencilOperationBits = readFakeShadowStencilOperationBits(stencilState);
			stencilValueBits = readStencilValueBits(stencilState);
			depthCompareIndex = givenCompareIndex >= 0 ? givenCompareIndex : COMPARE_FUNCTION_ALWAYS_INDEX;
		}
		else if (hairShadowDraw.kind === HAIR_SHADOW_DRAW_CAST) {
			stencilOperationBits = readStencilOperationBits(HAIR_SHADOW_CAST_STENCIL);
			stencilValueBits = readStencilValueBits(HAIR_SHADOW_CAST_STENCIL);
		}
		else {
			[stencilOperationBits, stencilValueBits] = readHairShadowReceiverStencil(state, !isCovering);
		}
		const appliedRenderState = this.applyDrawRenderState(stencilOperationBits, stencilValueBits, depthCompareIndex, hairShadowDraw === null && options.depthWrite === true ? 1 : 0);
		this.drawElementRange(meshDraw.indexStart, meshDraw.indexCount, meshDraw.instanceCount, meshDraw.mesh.bodyIndexComponentType);
		this.releaseDrawRenderState(appliedRenderState);
		this.releaseDrawCullMode(state[DRAW_STATE_CULL_MODE]);
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
	}

	//==============================================================================
	// 앞머리 그림자의 유니폼 올리기. (화면 공간 길은 깊이 판과 자리와 색, 메시 길은 밀지 않은 가짜 그림자의 색)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { object } hairShadowDraw - beginHairShadowDraws 의 인자.
	 * @private
	 */
	uploadHairShadowUniforms(shaderProgram, hairShadowDraw) {
		const color = hairShadowDraw.color;
		if (hairShadowDraw.kind !== HAIR_SHADOW_DRAW_COVER) {
			this.writeUniformFloats(shaderProgram, "fakeShadowShift", 3, 0, 0, 0);
			this.writeUniformFloats(shaderProgram, "fakeShadowColor", 3, color[0], color[1], color[2]);
			return;
		}
		const rect = hairShadowDraw.rect;
		this.bindTextureUnit(HAIR_DEPTH_TEXTURE_UNIT, this.readHairShadowTarget().getDepthTexture());
		this.writeUniformFloats(shaderProgram, "hairShadowColor", 3, color[0], color[1], color[2]);
		this.writeUniformFloats(shaderProgram, "hairShadowRect", 4, rect[0], rect[1], rect[2], rect[3]);
		this.writeUniformFloats(shaderProgram, "hairShadowOffset", 3, hairShadowDraw.offset[0], hairShadowDraw.offset[1], hairShadowDraw.softness);
	}

	//==============================================================================
	// 가짜 그림자의 유니폼 올리기. (해가 나아가는 쪽으로 밀 월드 옮김과 색)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16. (모형 공간 해 방향 덮기)
	 * @param { ToonLightSet } lightSet - 빛 묶음. (해 방향)
	 * @param { Array<any> } state - 푼 칸.
	 * @param { object } options - 그리기 꼴.
	 * @private
	 */
	uploadFakeShadowUniforms(shaderProgram, modelElements, lightSet, state, options) {
		const sunDirection = lightSet.getLightEnvironment().getSunDirection();
		const worldSunDirection = state[DRAW_STATE_SUN_DIRECTION_OVERRIDE] !== null ? writeSunOverrideDirection(state[DRAW_STATE_SUN_DIRECTION_OVERRIDE], state[DRAW_STATE_SUN_DIRECTION_SPACE], state[DRAW_STATE_SUN_DIRECTION_BLEND], modelElements, this.readViewRotationElements(), sunDirection, SUN_OVERRIDE_DIRECTION) : sunDirection;
		const shift = writeFakeShadowShift(options, worldSunDirection, FAKE_SHADOW_SUN_DIRECTION);
		const color = readFiniteList(options.fakeShadowColor, 3, FAKE_SHADOW_COLOR);
		this.writeUniformFloats(shaderProgram, "fakeShadowShift", 3, shift[0], shift[1], shift[2]);
		this.writeUniformFloats(shaderProgram, "fakeShadowColor", 3, System.Math.max(0, color[0]), System.Math.max(0, color[1]), System.Math.max(0, color[2]));
	}

	//==============================================================================
	// 가짜 그림자와 앞머리 그림자 프로그램의 짓기 요청. (정점 조각이 없는 재질은 재질 없는 것과 같은 프로그램을 쓴다)
	// - 셰이더를 든 재질의 알파 시험은 그 셰이더의 그림자 깊이에서 짓는다. (바탕색과 오파시티 텍스처를 읽는 변형, readMeshOverlayShader)
	//==============================================================================
	/**
	 * @param { MaterialBase | null } material - 재질.
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 타깃을 넣은 프로그램인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣은 프로그램인지.
	 * @param { number } shadowVariant - 갈래. (DEPTH_VARIANT_ALPHA_TEST 1, DEPTH_VARIANT_DISSOLVE 2, DEPTH_VARIANT_UV_MOTION 4 의 합)
	 * @param { string } pass - ShaderPass.fakeShadow 나 hairShadow.
	 * @param { boolean } hasVertexColor - 모형 파일의 꼭짓점 색을 가진 모형인지. (셰이더를 든 재질의 알파 시험이 그 알파도 읽는다)
	 * @returns { object } Shader.readProgramSources 의 요청. (shader 는 지을 셰이더)
	 * @private
	 */
	createFakeShadowRequest(material, instanceLayout, isMorphed, isLodFaded, shadowVariant, pass, hasVertexColor) {
		const meshShader = material !== null ? material.getShader() : null;
		if (meshShader !== null && (shadowVariant & DEPTH_VARIANT_ALPHA_TEST) !== 0) {
			return this.createMeshProgramRequest(readMeshOverlayShader(meshShader), material, instanceLayout, pass, isMorphed, isLodFaded, true, false, this.readMeshDepthKeywordMask(meshShader, material, true, (shadowVariant & DEPTH_VARIANT_DISSOLVE) !== 0, hasVertexColor), 0);
		}
		const chunkMaterial = material !== null && material.getVertexChunk() !== "" ? material : null;
		return System.Object.assign(this.createDepthVariantRequest(chunkMaterial, instanceLayout, isMorphed, isLodFaded, shadowVariant), { shader: TOON_SHADER, pass: pass });
	}

	//==============================================================================
	// 가짜 그림자와 앞머리 그림자 프로그램 칸 반환. (처음 쓸 때 짓는다, 미리 짓기가 맡긴 것이 있으면 그것을 끝내 쓴다, 짓지 못하면 알리고 null 을 기억한다)
	//==============================================================================
	/**
	 * @param { MaterialBase | null } material - 재질. (정점 조각만 쓴다)
	 * @param { ToonInstanceLayout | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프 타깃을 쓰는 그리기인지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더로 그리는 그리기인지.
	 * @param { number } shadowVariant - 갈래. (readFakeShadowVariant)
	 * @param { string } pass - ShaderPass.fakeShadow 나 hairShadow.
	 * @param { boolean } hasVertexColor - 모형 파일의 꼭짓점 색을 가진 모형인지.
	 * @returns { object | null } { program, kind } (짓지 못했으면 null)
	 * @private
	 */
	readFakeShadowEntry(material, instanceLayout, isMorphed, isLodFaded, shadowVariant, pass, hasVertexColor) {
		const last = this.#lastFakeShadowProgram;
		const materialVersion = material !== null ? material.getVersion() : 0; // 재질의 텍스처가 생기고 없어지면 알파 시험의 글이 바뀐다.
		if (last !== null && last.material === material && last.materialVersion === materialVersion && last.instanceLayout === instanceLayout && last.isMorphed === isMorphed && last.isLodFaded === isLodFaded && last.shadowVariant === shadowVariant && last.pass === pass && last.hasVertexColor === hasVertexColor) {
			return last.entry;
		}
		const request = this.createFakeShadowRequest(material, instanceLayout, isMorphed, isLodFaded, shadowVariant, pass, hasVertexColor);
		const key = ShaderProgramCache.readProgramKey(request);
		let entry = this.#fakeShadowPrograms.get(key);
		if (entry === undefined) {
			entry = null;
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			let shaderProgram = null;
			try {
				shaderProgram = this.takePendingBuild(key);
				if (shaderProgram === null) {
					shaderProgram = this.#programCache.startProgram(request.shader, request, false);
				}
				shaderProgram.finishBuild();
				const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
				shaderProgram.useProgram();
				const materialSamplerList = request.shader === TOON_SHADER ? [["baseColorTexture", BASE_COLOR_TEXTURE_UNIT], ["uvMotionMaskTexture", UV_MOTION_MASK_TEXTURE_UNIT]] : this.readMeshShaderTable(material.getShader()).samplerUnitTable;
				for (const [samplerName, unit] of [["controlTexture", CONTROL_TEXTURE_UNIT], ["hairDepthTexture", HAIR_DEPTH_TEXTURE_UNIT], ...materialSamplerList]) {
					const location = shaderProgram.getUniformLocation(samplerName);
					if (location !== null) {
						webGL2RenderingContext.uniform1i(location, unit);
					}
				}
				for (const [blockName, binding] of [[MATERIAL_BLOCK_NAME, MATERIAL_BLOCK_BINDING], [MESH_MATERIAL_BLOCK_NAME, MATERIAL_BLOCK_BINDING], [FRAME_BLOCK_NAME, FRAME_BLOCK_BINDING]]) {
					const blockIndex = webGL2RenderingContext.getUniformBlockIndex(shaderProgram.getProgram(), blockName);
					if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
						webGL2RenderingContext.uniformBlockBinding(shaderProgram.getProgram(), blockIndex, binding);
					}
				}
				webGL2RenderingContext.useProgram(previousProgram);
				entry = { program: shaderProgram, kind: pass === ShaderPass.hairShadow ? ToonProgramKind.hairShadow : ToonProgramKind.fakeShadow };
			}
			catch (error) {
				if (shaderProgram !== null) {
					shaderProgram.destroy();
				}
				const name = material !== null && material.getName() !== "" ? material.getName() : `${material !== null ? material.getId() : 0}`;
				System.console.error(`ToonRenderer: 머티리얼 ${name} 의 ${pass === ShaderPass.hairShadow ? "앞머리 그림자" : "가짜 그림자"} 셰이더를 짓지 못해 그리기를 건너뜁니다.`, error);
				// 셰이더 탓이면 게임에 한 번 알리고 기억한다. 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
				if (!reportShaderBuildFailure(webGL2RenderingContext, `ToonRenderer.${name}`, error)) {
					return null;
				}
			}
			this.#fakeShadowPrograms.set(key, entry);
		}
		this.#lastFakeShadowProgram = { material: material, materialVersion: materialVersion, instanceLayout: instanceLayout, isMorphed: isMorphed, isLodFaded: isLodFaded, shadowVariant: shadowVariant, pass: pass, hasVertexColor: hasVertexColor, entry: entry };
		return entry;
	}

	//==============================================================================
	// 푼 칸의 렌더 상태 걸기. (스텐실, 깊이 비교, 깊이 쓰기, Renderer3D.applyDrawRenderState)
	// - 프로브를 찍는 판에는 스텐실이 없어 스텐실을 걸지 않는다. 뒷면만 그리는 프로브 패스는 깊이 비교도 그 패스의 것(LESS) 그대로 둔다.
	//==============================================================================
	/**
	 * @param { Array<any> } state - readDrawEntry 의 푼 칸.
	 * @returns { number } releaseDrawRenderState 에 넘길 비트.
	 * @private
	 */
	applyDrawStateRenderState(state) {
		const stencilOperationBits = this.#captureState === null ? state[DRAW_STATE_STENCIL_OPERATION_BITS] : -1;
		const depthCompareIndex = this.#isBackfaceCapture ? COMPARE_FUNCTION_LESS_EQUAL_INDEX : state[DRAW_STATE_DEPTH_COMPARE];
		return this.applyDrawRenderState(stencilOperationBits, state[DRAW_STATE_STENCIL_VALUE_BITS], depthCompareIndex, state[DRAW_STATE_DEPTH_WRITE]);
	}

	//==============================================================================
	// 셰이더의 장면 키워드 비트와 샘플러 유닛 표. (셰이더마다 한 번 짓는다)
	// - 장면 키워드 이름은 엔진 셰이더(meshshaders.js)와 같다. 셰이더가 갖추지 않은 키워드는 0 이라 켜지지 않는다.
	// - 재질 텍스처의 유닛은 샘플러 목록 차례로 준다. 그림자와 모서리 어둠은 툰과 같은 유닛이다.
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @returns { object } { shadow, softShadow, shadowCompare, pointLights, localShadow, fillLight, fog, environmentReflection, reflectionProbe, reflectionProbeBlending, reflectionProbeBoxProjection, lightmap, lightmapDirection, lightmapBicubic, characterShadow, shadowExtinction, ambientOcclusionColor, reflectionShare, alphaTest, encodedColorTexture, vertexColor, opaqueAlpha, dissolve, baseTexture, samplerUnitTable }.
	 * @private
	 */
	readMeshShaderTable(shader) {
		let table = this.#meshShaderTables.get(shader);
		if (table === undefined) {
			table = { alphaTest: shader.readMaterialKeywordBit("alphaTest"), encodedColorTexture: shader.readMaterialKeywordBit("encodedColorTexture"), vertexColor: shader.readMaterialKeywordBit("vertexColor"), opaqueAlpha: shader.readMaterialKeywordBit("opaqueAlpha"), dissolve: shader.readMaterialKeywordBit("dissolve"), baseTexture: shader.readMaterialKeywordBit("baseTexture"), samplerUnitTable: new System.Map([["shadowTexture", SHADOW_TEXTURE_UNIT], ["localShadowTexture", LOCAL_SHADOW_TEXTURE_UNIT], [TOON_AMBIENT_OCCLUSION_SAMPLER_NAME, AMBIENT_OCCLUSION_TEXTURE_UNIT], [ENVIRONMENT_REFLECTION_SAMPLER_NAME, ENVIRONMENT_REFLECTION_TEXTURE_UNIT], [REFLECTION_PROBE_SAMPLER_NAME, REFLECTION_PROBE_TEXTURE_UNIT], [LIGHTMAP_SAMPLER_NAME, LIGHTMAP_TEXTURE_UNIT], [LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_TEXTURE_UNIT]]) };
			if (table.dissolve !== 0) {
				table.samplerUnitTable.set("controlTexture", CONTROL_TEXTURE_UNIT); // 디졸브 마스크. (툰과 같은 유닛)
			}
			for (const name of ["shadow", "softShadow", "shadowCompare", "pointLights", "localShadow", "fillLight", "fog", "environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic", "characterShadow", "shadowExtinction", "ambientOcclusionColor", "reflectionShare", "plainDraw"]) {
				table[name] = shader.readSceneKeywordBit(name);
			}
			let unitIndex = 0;
			for (const name of shader.readSamplerNameList(-1, -1)) {
				if (!table.samplerUnitTable.has(name)) {
					table.samplerUnitTable.set(name, MESH_TEXTURE_UNIT_LIST[unitIndex]);
					unitIndex += 1;
				}
			}
			this.#meshShaderTables.set(shader, table);
		}
		return table;
	}

	//==============================================================================
	// 재질이 켠 키워드의 재질 낱말과 묶을 텍스처 목록. (재질의 바뀜 차례 번호가 같으면 앞서 읽은 것)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @returns { object } { version, shader, keywordMask, textureList }.
	 * @private
	 */
	readMeshMaterialState(shader, material) {
		let materialState = this.#meshMaterialStates.get(material);
		if (materialState === undefined || materialState.version !== material.getVersion() || materialState.shader !== shader) {
			const table = this.readMeshShaderTable(shader);
			let keywordMask = material.readKeywordList().reduce((mask, name) => mask | shader.readMaterialKeywordBit(name), 0) & ~(table.alphaTest | table.encodedColorTexture | table.vertexColor | table.opaqueAlpha | table.dissolve);
			// 값 그대로 올린 sRGB 색 텍스처는 선형 색 공간에서만 따로 푼다. (감마 색 공간의 셰이더는 원래 푼다)
			keywordMask |= this.getColorSpace() === ColorSpace.linear && material.hasMeshEncodedColorTexture() ? table.encodedColorTexture : 0;
			materialState = { version: material.getVersion(), shader: shader, keywordMask: keywordMask, textureList: material.readMeshTextureList(this.getWebGL2RenderingContext()) };
			this.#meshMaterialStates.set(material, materialState);
		}
		return materialState;
	}

	//==============================================================================
	// 셰이더를 든 재질의 그리기 하나의 재질 낱말. (재질이 켠 키워드에 알파 시험, 디졸브, 모형의 꼭짓점 색, 알파 읽지 않기를 더한다, 미리 짓기도 이것으로 짓는다)
	// - 알파 읽지 않기는 모형 파일이 불투명으로 정한 재질이나 그리기 꼴의 isAlphaIgnored 의 불투명한 몸에만 건다. 그리기 꼴이나 재질이 알파 문턱이나 섞는 방식을 정하면 그 알파를 읽는다.
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { boolean } isAlphaTested - 알파 시험을 하는 그리기인지. (그리기 꼴이나 재질의 문턱)
	 * @param { boolean } isDissolved - 디졸브를 켠 그리기인지.
	 * @param { boolean } isAlphaIgnored - 바탕색 텍스처와 꼭짓점 색의 알파를 읽지 않는 그리기인지. (푼 칸 DRAW_STATE_IS_ALPHA_IGNORED)
	 * @param { boolean } hasVertexColor - 모형 파일의 꼭짓점 색을 가진 모형인지.
	 * @returns { number } 재질 낱말.
	 * @private
	 */
	readMeshDrawKeywordMask(shader, material, isAlphaTested, isDissolved, isAlphaIgnored, hasVertexColor) {
		const table = this.readMeshShaderTable(shader);
		const keywordMask = this.readMeshMaterialState(shader, material).keywordMask | (hasVertexColor ? table.vertexColor : 0) | (isDissolved ? table.dissolve : 0);
		if (isAlphaTested) {
			return keywordMask | table.alphaTest;
		}
		const hasAlpha = (keywordMask & (table.baseTexture | table.vertexColor)) !== 0;
		return hasAlpha && isAlphaIgnored ? keywordMask | table.opaqueAlpha : keywordMask;
	}

	//==============================================================================
	// 셰이더를 든 재질의 그리기가 켜는 장면 낱말. (해 그림자와 거르기, 점광과 그 그림자, 채움 빛, 안개, 환경 반사)
	// - 해 그림자는 그리기 꼴(receivesShadow)과 재질(getReceivesShadow)이 모두 받고 받을 그림자가 있을 때 켠다. 받지 않으면 점광 그림자도 끈다. (툰과 같은 뜻)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { boolean } isShadowReceived - 그리기 꼴이 그림자를 받는지.
	 * @param { boolean } isShadowExtinction - 그림자 꿰뚫음 계수가 0 보다 큰 그리기인지.
	 * @returns { number } 장면 낱말.
	 * @private
	 */
	readMeshSceneKeywordMask(shader, material, lightEnvironment, isShadowReceived, isShadowExtinction) {
		const table = this.readMeshShaderTable(shader);
		let sceneKeywordMask = 0;
		const receivesShadow = isShadowReceived && material.getReceivesShadow();
		if (receivesShadow && this.readActiveShadowInput() !== null) {
			sceneKeywordMask |= table.shadow;
			sceneKeywordMask |= this.#shadowFilter !== ShadowFilter.hard ? table.softShadow : 0;
			sceneKeywordMask |= this.#shadowFilter !== ShadowFilter.pcss16 && this.#shadowFilter !== ShadowFilter.pcss32 ? table.shadowCompare : 0;
			sceneKeywordMask |= this.readActiveShadowInput().characterInput !== null ? table.characterShadow : 0; // 캐릭터 칸이 있는 판은 받는 몸이 모두 칸 자리로 읽는다. (툰과 같다)
			sceneKeywordMask |= isShadowExtinction && this.#isShadowExtinctionEnabled && this.readActiveShadowInput().isEmpty !== true ? table.shadowExtinction : 0;
		}
		if (lightEnvironment.getPointLightCount() > 0) {
			sceneKeywordMask |= table.pointLights;
			sceneKeywordMask |= receivesShadow && this.readActiveLocalShadowInput() !== null ? table.localShadow : 0;
		}
		const fillColor = lightEnvironment.getFillLight().color;
		if (fillColor[0] !== 0 || fillColor[1] !== 0 || fillColor[2] !== 0) {
			sceneKeywordMask |= table.fillLight;
		}
		if (lightEnvironment.getFog() !== null && material.getReceivesFog()) {
			sceneKeywordMask |= table.fog;
		}
		if (lightEnvironment.isReflectionActive()) {
			sceneKeywordMask |= table.environmentReflection;
		}
		if (this.isAmbientOcclusionColored()) {
			sceneKeywordMask |= table.ambientOcclusionColor;
		}
		return this.#isPlainDrawing ? sceneKeywordMask | table.plainDraw : sceneKeywordMask;
	}

	//==============================================================================
	// 꼴 없는 그리기인지. (부르는 쪽의 상태로 그리는 패스가 꼴 없이 연 것, 모서리 어둠과 재질 조각이 없을 때, 장면 키워드 plainDraw 를 갖춘 옛 겉모습 Lit 셰이더만)
	//==============================================================================
	/**
	 * @param { MaterialBase | null } material - 재질.
	 * @returns { boolean } 꼴이 없으면 true.
	 * @private
	 */
	isPlainDraw(material) {
		if (this.#directPass === null || !this.#directPass.isPlain || material === null || material.getShader() === null || this.readMeshShaderTable(material.getShader()).plainDraw === 0) {
			return false;
		}
		return this.#ambientOcclusionInput === null && material.getUniformChunk() === "" && material.getVertexChunk() === "" && material.getSurfaceChunk() === "" && material.getLightChunk() === "";
	}

	//==============================================================================
	// 셰이더를 든 재질의 그리기가 받는 바탕빛 길. (재질이 반구로 정했으면 반구, 장면 빛에 값이 든 라이트 프로브가 있으면 그것, 아니면 장면 빛이 고른 길, 셰이더가 갖추지 않은 길은 반구)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { boolean } [isPlanned] - 아직 찍지 않은 라이트 프로브도 있는 것으로 볼지. (미리 짓기)
	 * @param { Lightmap | null } [lightmap] - 그리기가 받을 라이트맵. (없으면 null)
	 * @returns { string } IndirectMode.
	 * @private
	 */
	readMeshIndirectMode(shader, material, lightEnvironment, isPlanned = false, lightmap = null) {
		const indirectSource = material.getReceivesIndirect();
		if (indirectSource === IndirectSource.hemisphere) {
			return IndirectMode.hemisphere;
		}
		if (lightmap !== null && (indirectSource === IndirectSource.auto || indirectSource === IndirectSource.lightmap) && shader.readIndirectMode(IndirectMode.lightmap) === IndirectMode.lightmap) {
			return lightEnvironment.isLightmapDirectional() && lightmap.getDirectionTexture() !== null ? IndirectMode.directionalLightmap : IndirectMode.lightmap;
		}
		const lightProbes = isPlanned ? lightEnvironment.getLightProbes() : lightEnvironment.readActiveLightProbes();
		if (lightProbes !== null && indirectSource !== IndirectSource.environment && shader.readIndirectMode(IndirectMode.lightProbe) === IndirectMode.lightProbe) {
			return IndirectMode.lightProbe;
		}
		return shader.readIndirectMode(lightEnvironment.readActiveIndirectMode());
	}

	//==============================================================================
	// 샘플러 한도를 넘으면 환경 반사와 방향 라이트맵과 반사 프로브 빼기. (재질 텍스처와 켠 내장 샘플러를 더해 넘을 때, 환경 반사부터 빼고 바탕빛으로 대신한다)
	// - 차례는 환경 반사, 방향 라이트맵(노멀 맵이 구운 빛에 걸리지 않는다), 반사 프로브다. 라이트맵의 색은 구운 직접 빛까지 담아서 빼지 않는다.
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { number } materialKeywordMask - 재질 낱말.
	 * @param { number } sceneKeywordMask - 장면 낱말.
	 * @returns { number } 장면 낱말.
	 * @private
	 */
	limitMeshReflection(shader, material, materialKeywordMask, sceneKeywordMask) {
		const table = this.readMeshShaderTable(shader);
		if ((sceneKeywordMask & (table.environmentReflection | table.lightmapDirection | table.reflectionProbe)) === 0 || material.getSamplerCount() + shader.readSamplerCount(materialKeywordMask, sceneKeywordMask) <= SHADER_MAXIMUM_SAMPLERS) {
			return sceneKeywordMask;
		}
		let mask = sceneKeywordMask & ~table.environmentReflection;
		if ((mask & table.lightmapDirection) !== 0 && material.getSamplerCount() + shader.readSamplerCount(materialKeywordMask, mask) > SHADER_MAXIMUM_SAMPLERS) {
			mask &= ~table.lightmapDirection;
		}
		if ((mask & table.reflectionProbe) === 0 || material.getSamplerCount() + shader.readSamplerCount(materialKeywordMask, mask) <= SHADER_MAXIMUM_SAMPLERS) {
			return mask;
		}
		return mask & ~(table.reflectionProbe | table.reflectionProbeBlending | table.reflectionProbeBoxProjection);
	}

	//==============================================================================
	// 미리 지을 몸의 장면 낱말과 바탕빛 길. (기본 장면 빛의 환경맵은 첫 프레임을 시작할 때 지어지므로 다 지어진 뒤의 것으로 본다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { number } materialKeywordMask - 재질 낱말.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { boolean } isShadowReceived - 그리기 꼴이 그림자를 받는지.
	 * @param { boolean } isShadowExtinction - 그림자 꿰뚫음 계수가 0 보다 큰 그리기인지.
	 * @param { Lightmap | null } [lightmap] - 그리기가 받을 라이트맵. (없으면 null)
	 * @returns { object } { sceneKeywordMask, indirectMode }.
	 * @private
	 */
	readMeshPlannedScene(shader, material, materialKeywordMask, lightEnvironment, isShadowReceived, isShadowExtinction, lightmap = null) {
		let sceneKeywordMask = this.readMeshSceneKeywordMask(shader, material, lightEnvironment, isShadowReceived, isShadowExtinction);
		let indirectMode = this.readMeshIndirectMode(shader, material, lightEnvironment, true, lightmap);
		const isLightmap = indirectMode === IndirectMode.lightmap || indirectMode === IndirectMode.directionalLightmap;
		if (lightEnvironment === this.#lightSet.getLightEnvironment() && lightEnvironment.getEnvironmentMap() !== null) {
			lightEnvironment.followQualitySettings();
			sceneKeywordMask |= lightEnvironment.isReflectionEnabled() ? this.readMeshShaderTable(shader).environmentReflection : 0;
			indirectMode = material.getReceivesIndirect() === IndirectSource.hemisphere || indirectMode === IndirectMode.lightProbe || isLightmap ? indirectMode : shader.readIndirectMode(lightEnvironment.getIndirectMode());
		}
		if (isLightmap) {
			const table = this.readMeshShaderTable(shader);
			sceneKeywordMask = this.limitMeshReflection(shader, material, materialKeywordMask, this.applyBakedKeywords(table, lightEnvironment, sceneKeywordMask, indirectMode, lightEnvironment.readBakedLightMask()));
			return { sceneKeywordMask: sceneKeywordMask, indirectMode: (sceneKeywordMask & table.lightmapDirection) !== 0 ? IndirectMode.directionalLightmap : IndirectMode.lightmap };
		}
		return { sceneKeywordMask: this.limitMeshReflection(shader, material, materialKeywordMask, sceneKeywordMask), indirectMode: indirectMode };
	}

	//==============================================================================
	// 셰이더를 든 재질의 프로그램 요청 짓기. (조각이 없는 재질은 재질 번호를 빼 같은 키워드의 재질끼리 프로그램을 같이 쓴다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { InstanceLayout3D | null } instanceLayout - 인스턴스 꼴.
	 * @param { string } pass - 패스. (ShaderPass.forward 나 subsurface 나 shadowCaster)
	 * @param { boolean } isMorphed - 모프를 거는지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣는지.
	 * @param { boolean } isAlphaTested - 알파 시험 그림자 깊이인지.
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸인지.
	 * @param { number } materialKeywordMask - 재질 낱말.
	 * @param { number } sceneKeywordMask - 장면 낱말.
	 * @param { string } [indirectMode] - 바탕빛 길. (IndirectMode, 기본 hemisphere)
	 * @param { boolean } [isPointLightListed] - 물체마다의 점광 번호 목록을 도는 몸인지. (장면 낱말에 점광이 켜졌을 때만 받는다, 기본 false)
	 * @returns { object } ShaderProgramCache.readProgramKey 와 startProgram 의 요청.
	 * @private
	 */
	createMeshProgramRequest(shader, material, instanceLayout, pass, isMorphed, isLodFaded, isAlphaTested, isAmbientOcclusion, materialKeywordMask, sceneKeywordMask, indirectMode = IndirectMode.hemisphere, isPointLightListed = false) {
		const hasChunk = material.getVertexChunk() !== "" || (pass !== ShaderPass.shadowCaster && (material.getUniformChunk() !== "" || material.getSurfaceChunk() !== "" || material.getLightChunk() !== ""));
		return { shader: shader, material: hasChunk ? material : null, instanceLayout: instanceLayout, pass: pass, isMorphed: isMorphed, isLodFaded: isLodFaded, isAlphaTested: isAlphaTested, isAmbientOcclusion: isAmbientOcclusion, materialKeywordMask: materialKeywordMask, sceneKeywordMask: sceneKeywordMask, colorSpace: this.getColorSpace(), indirectMode: indirectMode, isPointLightListed: isPointLightListed && (sceneKeywordMask & this.readMeshShaderTable(shader).pointLights) !== 0 };
	}

	//==============================================================================
	// 셰이더를 든 재질의 프로그램 칸 꺼내기. (처음 부를 때 그 자리에서 짓는다, 미리 짓기가 맡긴 것이 있으면 그것을 끝낸다, 짓지 못하면 한 번 알리고 null)
	//==============================================================================
	/**
	 * @param { object } request - createMeshProgramRequest 의 결과.
	 * @param { MaterialBase } material - 재질. (알림 글의 이름)
	 * @returns { object | null } { program, lightEnvironment, lightVersion, lightOrigin, lightUnitScale }.
	 * @private
	 */
	readMeshProgramEntry(request, material) {
		const key = ShaderProgramCache.readProgramKey(request);
		let entry = this.#meshPrograms.get(key);
		if (entry !== undefined) {
			return entry;
		}
		if (this.#unlistedProgramKeys.has(key)) {
			this.deletePendingPrograms(this.takePendingBuild(key));
			return this.readMeshProgramEntry({ ...request, isPointLightListed: false }, material);
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		entry = null;
		let shaderProgram = null;
		try {
			shaderProgram = this.takePendingBuild(key);
			if (shaderProgram === null) {
				shaderProgram = this.#programCache.startProgram(request.shader, request, false);
			}
			shaderProgram.finishBuild();
			const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			shaderProgram.useProgram();
			for (const [samplerName, unit] of this.readMeshShaderTable(request.shader).samplerUnitTable) {
				const samplerLocation = shaderProgram.getUniformLocation(samplerName);
				if (samplerLocation !== null) {
					webGL2RenderingContext.uniform1i(samplerLocation, unit);
				}
			}
			for (const [blockName, binding] of [[MESH_MATERIAL_BLOCK_NAME, MATERIAL_BLOCK_BINDING], [FRAME_BLOCK_NAME, FRAME_BLOCK_BINDING]]) {
				const blockIndex = webGL2RenderingContext.getUniformBlockIndex(shaderProgram.getProgram(), blockName);
				if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
					webGL2RenderingContext.uniformBlockBinding(shaderProgram.getProgram(), blockIndex, binding);
				}
			}
			webGL2RenderingContext.useProgram(previousProgram);
			entry = { program: shaderProgram, lightEnvironment: null, lightVersion: -1, lightOrigin: null, lightUnitScale: -1, isPointLightListed: request.isPointLightListed === true && PointLightList.bindProgramBlocks(webGL2RenderingContext, shaderProgram) };
		}
		catch (error) {
			if (shaderProgram !== null) {
				shaderProgram.destroy();
			}
			const name = material.getName() !== "" ? material.getName() : `${material.getId()}`;
			if (request.isPointLightListed === true && !webGL2RenderingContext.isContextLost()) {
				// 점광 번호 목록을 넣어 짓지 못한 기기는 보통 몸으로 그린다. (고른 점광 여덟을 유니폼에 모아 올린다)
				System.console.warn(`ToonRenderer: 재질 ${name} (${request.shader.getName()}) 의 점광 번호 목록 셰이더를 짓지 못해 보통 셰이더로 그립니다.`, error);
				this.#unlistedProgramKeys.add(key);
				return this.readMeshProgramEntry(request, material);
			}
			System.console.error(`ToonRenderer: 재질 ${name} (${request.shader.getName()}) 의 셰이더를 짓지 못해 그리기를 건너뜁니다.`, error);
			// 컨텍스트를 잃은 탓이면 기억하지 않고 되살린 뒤 다시 짓는다.
			if (!reportShaderBuildFailure(webGL2RenderingContext, `ToonRenderer.${name}`, error)) {
				return null;
			}
		}
		this.#meshPrograms.set(key, entry);
		return entry;
	}

	//==============================================================================
	// 셰이더를 든 재질의 그림자 깊이와 가짜 그림자와 앞머리 그림자의 재질 낱말. (알파 시험이면 바탕색과 오파시티 텍스처와 모형의 꼭짓점 색, 디졸브를 켰으면 디졸브)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { boolean } isAlphaTested - 알파 시험을 하는지.
	 * @param { boolean } isDissolved - 녹은 자리를 버리는지.
	 * @param { boolean } hasVertexColor - 모형 파일의 꼭짓점 색을 가진 모형인지. (알파 시험이 그 알파도 읽는다)
	 * @returns { number } 재질 낱말.
	 * @private
	 */
	readMeshDepthKeywordMask(shader, material, isAlphaTested, isDissolved, hasVertexColor) {
		const table = this.readMeshShaderTable(shader);
		const alphaMask = isAlphaTested ? (this.readMeshMaterialState(shader, material).keywordMask & readMeshAlphaKeywordMask(shader)) | (hasVertexColor ? table.vertexColor : 0) : 0;
		return alphaMask | (isDissolved ? table.dissolve : 0);
	}

	//==============================================================================
	// 셰이더를 든 재질의 그림자 깊이 프로그램 칸. (알파 시험은 바탕색과 오파시티 텍스처를 읽는 변형, 조각과 인스턴스 꼴과 모프가 없는 것은 툰 기본 깊이와 같은 글이라 그것을 쓴다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { InstanceLayout3D | null } instanceLayout - 인스턴스 꼴.
	 * @param { boolean } isMorphed - 모프를 거는지.
	 * @param { boolean } isLodFaded - LOD 교차 페이드 디더를 넣는지.
	 * @param { boolean } isAlphaTested - 알파 시험 그림자 깊이인지.
	 * @param { boolean } isDissolved - 녹은 자리를 버리는 디졸브 그림자 깊이인지.
	 * @param { boolean } hasVertexColor - 모형 파일의 꼭짓점 색을 가진 모형인지. (알파 시험이 그 알파도 읽는다)
	 * @returns { object | null } 프로그램 칸.
	 * @private
	 */
	readMeshDepthEntry(shader, material, instanceLayout, isMorphed, isLodFaded, isAlphaTested, isDissolved, hasVertexColor) {
		if (!isAlphaTested && !isDissolved && instanceLayout === null && !isMorphed && !isLodFaded && material.getVertexChunk() === "" && this.#defaultProgramSet !== null && shader.getName().startsWith("vanilla/")) {
			return this.#defaultProgramSet.depth;
		}
		const materialKeywordMask = this.readMeshDepthKeywordMask(shader, material, isAlphaTested, isDissolved, hasVertexColor);
		return this.readMeshProgramEntry(this.createMeshProgramRequest(shader, material, instanceLayout, ShaderPass.shadowCaster, isMorphed, isLodFaded, isAlphaTested, false, materialKeywordMask, this.#isPlainDrawing ? this.readMeshShaderTable(shader).plainDraw : 0), material);
	}

	//==============================================================================
	// 셰이더를 든 재질의 텍스처 묶기. (셰이더의 샘플러는 정한 유닛에, 그 밖의 이름과 그리기 꼴의 textures 는 빈 유닛에 차례로 묶고 유닛을 넣는다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { object | null } textures - 그리기 꼴의 textures.
	 * @private
	 */
	bindMeshTextures(shaderProgram, shader, material, textures) {
		const samplerUnitTable = this.readMeshShaderTable(shader).samplerUnitTable;
		let unit = FIRST_MATERIAL_TEXTURE_UNIT;
		const bindFreeUnit = (uniformName, texture) => {
			if (unit < FIRST_MATERIAL_TEXTURE_UNIT + TOON_MAXIMUM_MATERIAL_TEXTURES) {
				this.bindTextureUnit(unit, texture);
				this.writeUniform1i(shaderProgram, uniformName, unit);
				unit += 1;
			}
		};
		for (const [uniformName, texture] of this.readMeshMaterialState(shader, material).textureList) {
			const samplerUnit = samplerUnitTable.get(uniformName);
			if (samplerUnit !== undefined) {
				this.bindTextureUnit(samplerUnit, texture);
			}
			else {
				bindFreeUnit(uniformName, texture);
			}
		}
		if (textures !== null) {
			for (const [uniformName, texture] of System.Object.entries(textures)) {
				bindFreeUnit(uniformName, texture);
			}
		}
	}

	//==============================================================================
	// 그리기 하나의 면 버리기 걸기. (그리기 앞, 뒤에 releaseDrawCullMode 로 푼다)
	// - 부르는 쪽의 상태로 그리는 패스(beginDirectPass)는 걸지 않는다. (면 버리기는 부르는 쪽 것이다)
	//==============================================================================
	/**
	 * @param { string } cullMode - 면 버리기. (CullMode, 푼 칸 DRAW_STATE_CULL_MODE)
	 * @private
	 */
	applyDrawCullMode(cullMode) {
		if (this.#directPass !== null) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (cullMode === CullMode.off) {
			webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		}
		else {
			this.applyCullFace(cullMode === CullMode.front ? webGL2RenderingContext.FRONT : webGL2RenderingContext.BACK);
		}
	}

	//==============================================================================
	// 그리기 하나의 면 버리기 풀기. (프레임의 그리기 상태로)
	//==============================================================================
	/**
	 * @param { string } cullMode - 걸 때와 같은 값.
	 * @private
	 */
	releaseDrawCullMode(cullMode) {
		if (this.#directPass !== null) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (cullMode === CullMode.off) {
			webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		}
		this.applyCullFace(webGL2RenderingContext.BACK);
	}

	//==============================================================================
	// 셰이더를 든 재질의 몸 샘플러 한도 보기. (재질 텍스처와 켠 내장 샘플러를 더해 SHADER_MAXIMUM_SAMPLERS 를 넘으면 모서리 어둠을 먼저 빼고, 그래도 넘으면 그리지 않는다, 한 번 알린다)
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { number } materialKeywordMask - 재질 낱말.
	 * @param { number } sceneKeywordMask - 장면 낱말.
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠을 걸었는지.
	 * @returns { boolean | null } 모서리 어둠을 읽을지. (한도를 넘으면 null)
	 * @private
	 */
	readMeshAmbientOcclusion(shader, material, materialKeywordMask, sceneKeywordMask, isAmbientOcclusion) {
		const samplerCount = material.getSamplerCount() + shader.readSamplerCount(materialKeywordMask, sceneKeywordMask);
		if (samplerCount + (isAmbientOcclusion ? 1 : 0) <= SHADER_MAXIMUM_SAMPLERS) {
			return isAmbientOcclusion;
		}
		const key = `${material.getId()}/mesh/${materialKeywordMask}/${sceneKeywordMask}`;
		if (!this.#programCache.isSamplerLimitReported(key)) {
			this.#programCache.addSamplerLimitReport(key);
			const name = material.getName() !== "" ? material.getName() : `${material.getId()}`;
			const result = samplerCount <= SHADER_MAXIMUM_SAMPLERS ? "모서리 어둠 없이 그립니다" : "그리기를 건너뜁니다";
			const error = new System.Error(`ToonRenderer: 재질 ${name} 의 조각 셰이더 샘플러가 한도 ${SHADER_MAXIMUM_SAMPLERS} 개를 넘어 ${result}. (재질 조각 ${material.getSamplerCount()} 개, 내장 ${shader.readSamplerNameList(materialKeywordMask, sceneKeywordMask).join(", ")})`);
			System.console.error(error.message);
			reportShaderBuildFailure(this.getWebGL2RenderingContext(), `ToonRenderer.${name}`, error);
		}
		return samplerCount <= SHADER_MAXIMUM_SAMPLERS ? false : null;
	}

	//==============================================================================
	// 셰이더를 든 재질의 몸 그리기. (drawWithCount 가 버텍스 어레이와 섞기, 감김을 정한 뒤 부른다)
	// - 빛은 그리기의 빛 묶음(없으면 기본)의 장면 빛이다. 툰 빛 반응은 빛 꼴(÷π)만 읽어 같은 빛에서 툰과 밝기 단위를 맞춘다.
	//==============================================================================
	/**
	 * @param { Shader } shader - 재질이 든 셰이더.
	 * @param { MaterialBase } material - 재질.
	 * @param { ToonLightSet } lightSet - 빛 묶음.
	 * @param { object } drawEntry - 그리기 기억 칸.
	 * @param { object } options - 그리기 꼴.
	 * @param { object } meshDraw - 그릴 것. (drawWithCount 가 정한 모형, 행렬, 인스턴스, 뼈대, 모프, 번호 범위)
	 * @private
	 */
	drawMeshMaterialBody(shader, material, lightSet, drawEntry, options, meshDraw) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const state = drawEntry.state;
		const lightEnvironment = lightSet.getLightEnvironment();
		const table = this.readMeshShaderTable(shader);
		const isMorphed = meshDraw.morphWeights !== null || this.#isPlainDrawing;
		const isLodFaded = meshDraw.lodFade < 1;
		const isDissolved = state[DRAW_STATE_DISSOLVE_AMOUNT] > 0;
		const materialKeywordMask = this.readMeshDrawKeywordMask(shader, material, state[DRAW_STATE_ALPHA_CUTOFF] > 0, isDissolved, state[DRAW_STATE_IS_ALPHA_IGNORED], meshDraw.mesh.hasVertexColor === true);
		let sceneKeywordMask = this.readMeshSceneKeywordMask(shader, material, lightEnvironment, options.receivesShadow !== false, state[DRAW_STATE_SHADOW_EXTINCTION] > 0);
		const lightmap = meshDraw.instanceCount > 0 ? null : lightEnvironment.readLightmap(options.lightmapIndex);
		let indirectMode = this.readMeshIndirectMode(shader, material, lightEnvironment, false, lightmap);
		const isLightmap = indirectMode === IndirectMode.lightmap || indirectMode === IndirectMode.directionalLightmap;
		const isBakedReceived = isLightmap || (indirectMode === IndirectMode.lightProbe && lightEnvironment.getLightProbes().hasBakedLights());
		const bakedLightMask = isBakedReceived ? lightEnvironment.readBakedLightMask() : 0;
		sceneKeywordMask = this.applyBakedKeywords(table, lightEnvironment, sceneKeywordMask, indirectMode, bakedLightMask);
		const reflectionProbes = table.reflectionProbe !== 0 ? lightEnvironment.readActiveReflectionProbes() : null;
		const isLightProbe = indirectMode === IndirectMode.lightProbe;
		if (reflectionProbes !== null || isLightProbe) {
			this.writeDrawSphere(PROBE_SPHERE, meshDraw, options.probeAnchor, this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, this.#hasInstanceBufferShift ? this.#instanceBufferShift : null, meshDraw.isProbeBatch);
			this.applyDirectProbeSphere();
		}
		if (reflectionProbes !== null) {
			sceneKeywordMask = this.addReflectionProbeKeywords(table, lightEnvironment, reflectionProbes, sceneKeywordMask);
		}
		sceneKeywordMask = this.limitMeshReflection(shader, material, materialKeywordMask, sceneKeywordMask);
		if (this.#isReflectionShareWritten) {
			sceneKeywordMask |= table.reflectionShare;
		}
		if (indirectMode === IndirectMode.directionalLightmap && (sceneKeywordMask & table.lightmapDirection) === 0) {
			indirectMode = IndirectMode.lightmap;
		}
		const isPointLightListed = (sceneKeywordMask & table.pointLights) !== 0 && lightEnvironment.isPointLightListed();
		// 앞의 그리기와 같은 요청이면 열쇠 글을 짓지 않는다. (정렬한 그리기 줄은 같은 재질이 이어진다)
		let last = this.#lastMeshProgram;
		if (last === null || last.isPointLightListed !== isPointLightListed || last.material !== material || last.version !== material.getVersion() || last.instanceLayout !== meshDraw.instanceLayout || last.materialKeywordMask !== materialKeywordMask || last.sceneKeywordMask !== sceneKeywordMask || last.indirectMode !== indirectMode || last.isMorphed !== isMorphed || last.isLodFaded !== isLodFaded || last.pass !== this.#meshBodyPass || last.ambientOcclusionInput !== this.#ambientOcclusionInput) {
			const isAmbientOcclusion = this.readMeshAmbientOcclusion(shader, material, materialKeywordMask, sceneKeywordMask, this.#ambientOcclusionInput !== null);
			const entry = isAmbientOcclusion !== null ? this.readMeshProgramEntry(this.createMeshProgramRequest(shader, material, meshDraw.instanceLayout, this.#meshBodyPass, isMorphed, isLodFaded, false, isAmbientOcclusion, materialKeywordMask, sceneKeywordMask, indirectMode, isPointLightListed), material) : null;
			last = { isPointLightListed: isPointLightListed, material: material, version: material.getVersion(), instanceLayout: meshDraw.instanceLayout, materialKeywordMask: materialKeywordMask, sceneKeywordMask: sceneKeywordMask, indirectMode: indirectMode, isMorphed: isMorphed, isLodFaded: isLodFaded, pass: this.#meshBodyPass, ambientOcclusionInput: this.#ambientOcclusionInput, entry: entry };
			this.#lastMeshProgram = entry !== null ? last : null;
		}
		const entry = last.entry;
		if (entry === null) {
			return;
		}
		const shaderProgram = entry.program;
		material.applyMeshTextureQuality(webGL2RenderingContext);
		shaderProgram.useProgram();
		this.uploadFrameBlock();
		this.uploadMeshLightUniforms(entry, lightSet, bakedLightMask);
		if (isPointLightListed) {
			this.applyDrawPointLights(entry, lightEnvironment, { mesh: meshDraw.mesh, modelElements: meshDraw.modelElements, instanceCount: meshDraw.instanceCount, instanceBuffer: meshDraw.instanceBuffer, drawBoundsKind: meshDraw.drawBoundsKind, material: material, isCulled: state[DRAW_STATE_IS_CULLED], vertexArray: meshDraw.vertexArray, batch: meshDraw.batch }, bakedLightMask, 0);
		}
		else if ((sceneKeywordMask & table.pointLights) !== 0) {
			const pointLightCulledMask = this.readPointLightCulledMask(lightEnvironment, meshDraw.drawBoundsKind, meshDraw.mesh, meshDraw.modelElements, meshDraw.instanceCount, meshDraw.instanceBuffer, material, state[DRAW_STATE_IS_CULLED], this.#instanceData, TOON_INSTANCE_FLOAT_COUNT, this.#hasInstanceBufferShift ? this.#instanceBufferShift : null);
			if (pointLightCulledMask !== 0) {
				this.getFrameStatistics().culledPointLightCount += readBitCount(pointLightCulledMask);
			}
			this.writeUniform1i(shaderProgram, "pointLightCulledMask", pointLightCulledMask | (bakedLightMask & BAKED_POINT_LIGHT_MASK));
		}
		this.uploadDrawUniforms(shaderProgram, meshDraw.modelElements, meshDraw.isSkinned, meshDraw.instancedMode, meshDraw.jointMatrices, meshDraw.instanceOrigin, meshDraw.mesh.vertexBuffer === null);
		if (isMorphed) {
			this.uploadMorphUniforms(shaderProgram, meshDraw.morphWeights !== null ? meshDraw.mesh.morph : null, meshDraw.morphWeights);
		}
		if (isLodFaded) {
			this.writeUniformFloats(shaderProgram, "lodFade", 1, meshDraw.lodFade);
		}
		this.bindMaterialBlock(this.readEntryMaterialBlock(drawEntry, options));
		this.bindMeshTextures(shaderProgram, shader, material, state[DRAW_STATE_TEXTURES]);
		material.uploadMeshUniforms(webGL2RenderingContext, shaderProgram);
		if (isDissolved) {
			this.uploadDissolveUniforms(shaderProgram, state, options);
		}
		const isShadowReceived = (sceneKeywordMask & table.shadow) !== 0;
		if (isShadowReceived) {
			this.bindTexture2D(SHADOW_TEXTURE_UNIT, this.readActiveShadowInput().depthTexture);
		}
		const isShadowExtinction = (sceneKeywordMask & table.shadowExtinction) !== 0;
		if (isShadowExtinction || (sceneKeywordMask & table.characterShadow) !== 0) {
			this.uploadShadowRegionUniforms(shaderProgram, state[DRAW_STATE_RECEIVES_CHARACTER_SHADOW], isShadowExtinction ? state[DRAW_STATE_SHADOW_EXTINCTION] : 0);
		}
		if ((sceneKeywordMask & table.ambientOcclusionColor) !== 0) {
			this.uploadAmbientOcclusionColor(shaderProgram);
		}
		if ((sceneKeywordMask & table.localShadow) !== 0) {
			this.bindTexture2D(LOCAL_SHADOW_TEXTURE_UNIT, this.readActiveLocalShadowInput().depthTexture);
		}
		if (this.#ambientOcclusionInput !== null) {
			this.bindTexture2D(AMBIENT_OCCLUSION_TEXTURE_UNIT, this.#ambientOcclusionInput.texture);
		}
		const isReflection = (sceneKeywordMask & table.environmentReflection) !== 0;
		const isHarmonics = indirectMode === IndirectMode.sphericalHarmonics;
		PROBE_FEATURES.isReflectionProbe = (sceneKeywordMask & table.reflectionProbe) !== 0;
		PROBE_FEATURES.isBlending = (sceneKeywordMask & table.reflectionProbeBlending) !== 0;
		if (PROBE_FEATURES.isReflectionProbe) {
			this.uploadReflectionProbes(entry, lightEnvironment, reflectionProbes);
		}
		PROBE_FEATURES.isLightProbe = isLightProbe;
		if (isLightProbe) {
			this.uploadLightProbes(shaderProgram, lightSet);
		}
		PROBE_FEATURES.isLightmap = isLightmap;
		if (isLightmap) {
			this.uploadLightmap(shaderProgram, lightmap, options.lightmapScaleOffset, lightEnvironment.getReflectionIntensity(), (sceneKeywordMask & table.lightmapDirection) !== 0);
		}
		if (PROBE_FEATURES.isReflectionProbe || isLightProbe || isLightmap ? isProbeEnvironmentBlockUsed(isHarmonics, isReflection, PROBE_FEATURES) : isReflection || isHarmonics) {
			this.bindEnvironment(lightEnvironment, isReflection, lightSet.getLightResponse().getLightModel().isEnergyNormalized ? 1 / System.Math.PI : 1);
		}
		const onBeforeDraw = state[DRAW_STATE_ON_BEFORE_DRAW];
		if (onBeforeDraw !== null) {
			this.applyActiveTexture(webGL2RenderingContext.TEXTURE0);
			onBeforeDraw(shaderProgram, webGL2RenderingContext, ToonProgramKind.solid);
			this.forgetUniformValues(shaderProgram);
		}
		const isTransparent = state[DRAW_STATE_IS_TRANSPARENT];
		// 그리기 꼴이 준 깊이 쓰기와 깊이 비교는 재질의 깊이 쓰기와 깊이 시험 끔보다 먼저다.
		const isMaterialDepthWriteSkipped = isTransparent || state[DRAW_STATE_DEPTH_WRITE] >= 0;
		const isDepthTestDisabled = this.#directPass === null && !material.getDepthTest() && readCompareFunctionIndex(options.depthCompare) < 0;
		const isMaterialDepthWriteOff = this.#directPass === null && !isMaterialDepthWriteSkipped && !material.getDepthWrite(); // 부르는 쪽의 상태로 그리는 패스는 그 패스를 연 쪽이 그리기 꼴로 준다.
		this.applyDrawCullMode(state[DRAW_STATE_CULL_MODE]);
		if (isMaterialDepthWriteOff) {
			webGL2RenderingContext.depthMask(false);
		}
		if (isDepthTestDisabled) {
			webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		}
		this.applyVertexArray(meshDraw.vertexArray);
		const isShadowDepthRead = isShadowReceived && (isShadowExtinction || (sceneKeywordMask & table.shadowCompare) === 0);
		if (isShadowDepthRead) {
			this.bindShadowDepthSampler(true);
		}
		const appliedRenderState = this.applyDrawStateRenderState(state);
		this.drawElementRange(meshDraw.indexStart, meshDraw.indexCount, meshDraw.instanceCount, meshDraw.mesh.bodyIndexComponentType);
		this.releaseDrawRenderState(appliedRenderState);
		if (isShadowDepthRead) {
			this.bindShadowDepthSampler(false);
		}
		if (isDepthTestDisabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
		}
		this.releaseDrawCullMode(state[DRAW_STATE_CULL_MODE]);
		if (isMaterialDepthWriteOff) {
			webGL2RenderingContext.depthMask(true);
		}
	}

	//==============================================================================
	// 이 빛 묶음과 빛 낱말의 툰 몸이 물체마다의 점광 번호 목록을 도는지. (장면의 점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많고 점광 고리를 켠 몸)
	//==============================================================================
	/**
	 * @param { ToonLightSet } lightSet - 빛 묶음.
	 * @param { number } lightFeatureMask - 빛 낱말.
	 * @returns { boolean } 번호 목록을 돌면 true.
	 * @private
	 */
	isPointLightListedDraw(lightSet, lightFeatureMask) {
		return (lightFeatureMask & TOON_LIGHT_FEATURE_POINT_LIGHTS) !== 0 && lightSet.getLightEnvironment().isPointLightListed();
	}

	//==============================================================================
	// 이 그리기에 걸 점광 고르기. (장면의 점광이 TOON_MAXIMUM_POINT_LIGHTS 보다 많을 때, 몸 프로그램을 쓰는 중에 부른다)
	// - 번호 목록을 도는 프로그램: 보통 그리기는 고른 번호를 유니폼 하나로, 묶어 그린 인스턴스는 저마다 고른 번호를 인스턴스 어트리뷰트로 준다. 빛 값은 장면의 유니폼 블록에 한 번 올린다.
	// - 그 밖의 프로그램(짓는 동안 대신 그리는 몸, 점광 유니폼을 직접 읽는 재질): 고른 점광을 여덟 칸 유니폼에 모아 올린다. 묶어 그린 인스턴스는 모두를 두르는 구로 한 번 고른다.
	// - 영구 인스턴스 버퍼는 버퍼 전체를 물체 하나로 보고 고른다. 뿌리기(Foliage3D)의 버퍼와 setInstanceBufferPointLightCellSize 를 부른 버퍼는 칸마다 고른 번호를 인스턴스 어트리뷰트로 준다. (applyCellPointLights)
	//   경계를 모르는 그리기는 카메라에 가까운 빛부터 고른다.
	//==============================================================================
	/**
	 * @param { object } entry - 몸 프로그램 칸.
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { object } draw - { mesh, modelElements, instanceCount, instanceBuffer, drawBoundsKind, material, isCulled, vertexArray, batch (자동 인스턴싱의 createBatchVertexArrays 칸, 아니면 null) }.
	 * @param { number } bakedLightMask - 이 그리기가 구운 것으로 이미 받은 빛의 비트. (0 이 아니면 직접까지 구운 점광을 뺀다)
	 * @param { number } removedPointParts - 여덟 칸 유니폼에서 기여를 없앨 점광 갈래. (LIGHT_UPLOAD_NO_POINT_* 의 합)
	 * @private
	 */
	applyDrawPointLights(entry, lightEnvironment, draw, bakedLightMask, removedPointParts) {
		if (this.#pointLightList === null) {
			this.#pointLightList = new PointLightList(this.getWebGL2RenderingContext());
		}
		const localShadowInput = this.readActiveLocalShadowInput();
		const record = this.#pointLightList.readRecord(lightEnvironment, this.getRenderOrigin(), localShadowInput !== null ? localShadowInput.lights : null);
		const limit = lightEnvironment.getPointLightCount();
		const isBakedSkipped = bakedLightMask !== 0;
		const isBoundsTrusted = draw.isCulled && draw.drawBoundsKind !== DRAW_BOUNDS_UNKNOWN && (draw.material === null || draw.material.getVertexChunk() === "");
		const frameStatistics = this.getFrameStatistics();
		if (entry.isPointLightListed === true) {
			this.#pointLightList.bind(record);
			if (draw.drawBoundsKind === DRAW_BOUNDS_INSTANCE_DATA) {
				frameStatistics.culledPointLightCount += record.lightCount - this.applyInstancePointLights(record, draw, limit, isBoundsTrusted, isBakedSkipped);
				this.writeUniformFloats(entry.program, "drawPointLights", 4, -1, 0, 0, 0);
				return;
			}
			if (draw.instanceBuffer !== null && draw.instanceBuffer.pointLightCells !== null && draw.instanceBuffer.pointLightCells.cellSize > 0) {
				updateInstancePointLightCells(draw.instanceBuffer, draw.mesh);
				const offset = draw.instanceBuffer.pointLightCells.offset;
				for (let axis = 0; axis < 3; ++axis) {
					offset[axis] = this.#instanceBufferOffset[axis];
				}
			}
			const maximumCount = draw.instanceBuffer !== null && draw.instanceBuffer.pointLightCells !== null ? this.applyCellPointLights(record, draw, limit, isBoundsTrusted, isBakedSkipped) : -1;
			if (maximumCount >= 0) {
				frameStatistics.culledPointLightCount += record.lightCount - maximumCount;
				this.writeUniformFloats(entry.program, "drawPointLights", 4, -1, 0, 0, 0);
				return;
			}
			if (draw.instanceBuffer !== null) {
				this.releaseCellPointLights(draw);
			}
		}
		const sphere = POINT_LIGHT_SPHERE;
		const isSphereTrusted = this.writePointLightSphere(sphere, draw) && isBoundsTrusted;
		const selectedCount = PointLightList.selectPointLights(record, sphere[0], sphere[1], sphere[2], sphere[3], limit, isSphereTrusted, isBakedSkipped);
		frameStatistics.culledPointLightCount += record.lightCount - selectedCount;
		if (entry.isPointLightListed === true) {
			const listValues = POINT_LIGHT_LIST_VALUES;
			PointLightList.writeSelectedList(listValues, 0, selectedCount);
			this.writeUniformFloats(entry.program, "drawPointLights", 4, listValues[0], listValues[1], listValues[2], listValues[3]);
			return;
		}
		const placedIndices = PLACED_POINT_LIGHTS;
		PointLightList.writePlacedIndices(placedIndices, selectedCount, record.shadowSlots);
		let culledMask = 0;
		let isSame = entry.placedLightSerial === record.serial;
		if (entry.placedLightIndices === undefined) {
			entry.placedLightIndices = new System.Int32Array(TOON_MAXIMUM_POINT_LIGHTS);
			isSame = false;
		}
		for (let place = 0; place < TOON_MAXIMUM_POINT_LIGHTS; ++place) {
			culledMask |= placedIndices[place] < 0 ? 1 << place : 0;
			isSame = isSame && entry.placedLightIndices[place] === placedIndices[place];
		}
		if (!isSame) {
			entry.placedLightSerial = record.serial;
			entry.placedLightIndices.set(placedIndices);
			uploadPointLights(this.getWebGL2RenderingContext(), entry.program, lightEnvironment.getPointLights(), placedIndices, TOON_MAXIMUM_POINT_LIGHTS, this.getRenderOrigin(), removedPointParts);
		}
		this.writeUniform1i(entry.program, "pointLightCulledMask", culledMask);
	}

	//==============================================================================
	// 점광을 고를 그리기의 경계 구 쓰기. (렌더 원점을 뺀 자리, 인스턴스를 여럿 담은 그리기는 모두를 두르는 구)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - 쓸 칸. ([x, y, z, 반지름])
	 * @param { object } draw - applyDrawPointLights 의 draw.
	 * @returns { boolean } 경계를 알면 true. (모르면 카메라 자리를 쓰고 false)
	 * @private
	 */
	writePointLightSphere(sphere, draw) {
		const mesh = draw.mesh;
		const bounds = readPointLightBounds(mesh);
		if (draw.drawBoundsKind === DRAW_BOUNDS_MODEL) {
			writeTransformedSphere(sphere, bounds.boundingCenter, bounds.boundingRadius, draw.modelElements, 0);
			return true;
		}
		if (draw.drawBoundsKind === DRAW_BOUNDS_INSTANCE_DATA) {
			// 가운데들의 상자를 두르는 구에 가장 큰 반지름을 더한다.
			const instanceData = this.#instanceData;
			let minimumX = System.Infinity;
			let minimumY = System.Infinity;
			let minimumZ = System.Infinity;
			let maximumX = -System.Infinity;
			let maximumY = -System.Infinity;
			let maximumZ = -System.Infinity;
			let radius = 0;
			for (let index = 0; index < draw.instanceCount; ++index) {
				writeTransformedSphere(sphere, bounds.boundingCenter, bounds.boundingRadius, instanceData, index * TOON_INSTANCE_FLOAT_COUNT);
				minimumX = System.Math.min(minimumX, sphere[0]);
				minimumY = System.Math.min(minimumY, sphere[1]);
				minimumZ = System.Math.min(minimumZ, sphere[2]);
				maximumX = System.Math.max(maximumX, sphere[0]);
				maximumY = System.Math.max(maximumY, sphere[1]);
				maximumZ = System.Math.max(maximumZ, sphere[2]);
				radius = System.Math.max(radius, sphere[3]);
			}
			sphere[0] = (minimumX + maximumX) * 0.5;
			sphere[1] = (minimumY + maximumY) * 0.5;
			sphere[2] = (minimumZ + maximumZ) * 0.5;
			sphere[3] = radius + readHypot(maximumX - minimumX, maximumY - minimumY, maximumZ - minimumZ) * 0.5;
			return true;
		}
		if (draw.drawBoundsKind === DRAW_BOUNDS_INSTANCE_BUFFER && draw.instanceBuffer !== null && writeInstanceBufferSphere(sphere, mesh, draw.instanceBuffer)) {
			if (this.#hasInstanceBufferShift) {
				for (let axis = 0; axis < 3; ++axis) {
					sphere[axis] += this.#instanceBufferShift[axis];
				}
			}
			return true;
		}
		const cameraPosition = this.getFrameCamera().position;
		const renderOrigin = this.getRenderOrigin();
		for (let axis = 0; axis < 3; ++axis) {
			sphere[axis] = cameraPosition[axis] - renderOrigin[axis];
		}
		sphere[3] = 0;
		return false;
	}

	//==============================================================================
	// 묶어 그린 인스턴스마다 점광을 골라 인스턴스 어트리뷰트로 올리기. (자동 인스턴싱의 묶음은 행렬과 장면의 점광이 그대로면 다시 고르지 않는다)
	//==============================================================================
	/**
	 * @param { object } record - PointLightList.readRecord 의 칸.
	 * @param { object } draw - applyDrawPointLights 의 draw. (행렬은 인스턴스 올리기 칸에 있다)
	 * @param { number } limit - 인스턴스 하나가 받을 수의 한도.
	 * @param { boolean } isBoundsTrusted - 경계를 믿는지.
	 * @param { boolean } isBakedSkipped - 직접까지 구운 점광을 뺄지.
	 * @returns { number } 가장 많이 고른 인스턴스의 수.
	 * @private
	 */
	applyInstancePointLights(record, draw, limit, isBoundsTrusted, isBakedSkipped) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const mesh = draw.mesh;
		const bounds = readPointLightBounds(mesh);
		let holder = draw.batch;
		if (holder === null) {
			holder = this.#meshPointLights.get(mesh);
			if (holder === undefined) {
				holder = { slotSerial: 0, pointLightBuffer: null, pointLightVertexArray: null, pointLightKey: null };
				this.#meshPointLights.set(mesh, holder);
			}
		}
		let key = holder.pointLightKey;
		if (draw.batch !== null && key !== null && key.recordSerial === record.serial && key.slotSerial === holder.slotSerial && key.limit === limit && key.isBoundsTrusted === isBoundsTrusted && key.isBakedSkipped === isBakedSkipped && key.boundingRadius === bounds.boundingRadius) {
			return key.maximumCount;
		}
		if (key === null) {
			key = {};
			holder.pointLightKey = key;
		}
		const instanceCount = draw.instanceCount;
		if (this.#pointLightListData.length < instanceCount * 4) {
			this.#pointLightListData = new System.Float32Array(instanceCount * 4);
		}
		const listData = this.#pointLightListData;
		const instanceData = this.#instanceData;
		const sphere = POINT_LIGHT_SPHERE;
		let maximumCount = 0;
		for (let index = 0; index < instanceCount; ++index) {
			writeTransformedSphere(sphere, bounds.boundingCenter, bounds.boundingRadius, instanceData, index * TOON_INSTANCE_FLOAT_COUNT);
			const selectedCount = PointLightList.selectPointLights(record, sphere[0], sphere[1], sphere[2], sphere[3], limit, isBoundsTrusted, isBakedSkipped);
			PointLightList.writeSelectedList(listData, index * 4, selectedCount);
			maximumCount = System.Math.max(maximumCount, selectedCount);
		}
		key.recordSerial = record.serial;
		key.slotSerial = holder.slotSerial;
		key.limit = limit;
		key.isBoundsTrusted = isBoundsTrusted;
		key.isBakedSkipped = isBakedSkipped;
		key.boundingRadius = bounds.boundingRadius;
		key.maximumCount = maximumCount;
		if (holder.pointLightBuffer === null) {
			holder.pointLightBuffer = webGL2RenderingContext.createBuffer();
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, holder.pointLightBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, listData, webGL2RenderingContext.DYNAMIC_DRAW, 0, instanceCount * 4);
		if (holder.pointLightVertexArray !== draw.vertexArray) {
			holder.pointLightVertexArray = draw.vertexArray;
			webGL2RenderingContext.bindVertexArray(draw.vertexArray);
			webGL2RenderingContext.enableVertexAttribArray(POINT_LIGHT_LIST_ATTRIBUTE_LOCATION);
			webGL2RenderingContext.vertexAttribPointer(POINT_LIGHT_LIST_ATTRIBUTE_LOCATION, 4, webGL2RenderingContext.FLOAT, false, 16, 0);
			webGL2RenderingContext.vertexAttribDivisor(POINT_LIGHT_LIST_ATTRIBUTE_LOCATION, 1);
			webGL2RenderingContext.bindVertexArray(null);
		}
		return maximumCount;
	}

	//==============================================================================
	// 뿌리기의 칸이나 인스턴스 버퍼의 구역마다 점광을 골라 그 칸의 인스턴스에 인스턴스 어트리뷰트로 올리기.
	// - 칸, 장면의 점광, 옮김이 그대로면 다시 고르지 않는다. 다시 골라도 칸마다의 인스턴스 수와 번호가 그대로면 올리지 않는다. (카메라 상대 그리기의 렌더 원점은 번호를 바꾸지 않는다)
	// - 버퍼 하나를 여러 메시(줄기와 잎)가 같이 쓰므로 번호 버퍼도 같이 쓴다. 경계를 믿는지와 구운 점광을 빼는지가 다른 그리기만 번호 버퍼가 따로다.
	//==============================================================================
	/**
	 * @param { object } record - PointLightList.readRecord 의 칸.
	 * @param { object } draw - applyDrawPointLights 의 draw. (instanceBuffer.pointLightCells 는 { count, values (칸마다 구의 가운데 셋, 반지름, 인스턴스 수), offset (버퍼 전체의 월드 옮김), generation })
	 * @param { number } limit - 칸 하나가 받을 수의 한도.
	 * @param { boolean } isBoundsTrusted - 경계를 믿는지.
	 * @param { boolean } isBakedSkipped - 직접까지 구운 점광을 뺄지.
	 * @returns { number } 가장 많이 고른 칸의 수. (칸의 인스턴스 수가 그리는 수보다 적으면 -1, 버퍼 전체로 고른다)
	 * @private
	 */
	applyCellPointLights(record, draw, limit, isBoundsTrusted, isBakedSkipped) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const instanceBuffer = draw.instanceBuffer;
		const cells = instanceBuffer.pointLightCells;
		if (instanceBuffer.pointLightLists === null) {
			instanceBuffer.pointLightLists = [null, null, null, null];
		}
		const listIndex = (isBoundsTrusted ? 1 : 0) + (isBakedSkipped ? 2 : 0);
		let list = instanceBuffer.pointLightLists[listIndex];
		if (list === null) {
			list = { buffer: webGL2RenderingContext.createBuffer(), pointLights: null, limit: -1, generation: -1, mapGeneration: -1, offset: [0, 0, 0], values: new System.Float32Array(0), cellCount: -1, instanceCount: 0, maximumCount: 0 };
			instanceBuffer.pointLightLists[listIndex] = list;
		}
		const offset = cells.offset;
		if (list.pointLights !== record.pointLights || list.limit !== limit || list.generation !== cells.generation || list.offset[0] !== offset[0] || list.offset[1] !== offset[1] || list.offset[2] !== offset[2]) {
			list.pointLights = record.pointLights;
			list.limit = limit;
			list.generation = cells.generation;
			for (let axis = 0; axis < 3; ++axis) {
				list.offset[axis] = offset[axis];
			}
			this.uploadCellPointLights(record, cells, list, limit, isBoundsTrusted, isBakedSkipped);
		}
		if (list.instanceCount < draw.instanceCount) {
			return -1;
		}
		const vertexArrays = instanceBuffer.vertexArrays.get(draw.mesh);
		if (vertexArrays.pointLightBuffer !== list.buffer) {
			vertexArrays.pointLightBuffer = list.buffer;
			const location = instanceBuffer.layout.getPointLightLocation();
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, list.buffer);
			webGL2RenderingContext.bindVertexArray(draw.vertexArray);
			webGL2RenderingContext.enableVertexAttribArray(location);
			webGL2RenderingContext.vertexAttribPointer(location, 4, webGL2RenderingContext.FLOAT, false, 16, 0);
			webGL2RenderingContext.vertexAttribDivisor(location, 1);
			webGL2RenderingContext.bindVertexArray(null);
		}
		return list.maximumCount;
	}

	//==============================================================================
	// 버퍼 전체로 고르는 그리기의 버텍스 어레이에서 번호 버퍼 떼기. (구역으로 고르다 만 버퍼가 커지면 앞의 번호 버퍼가 모자란다)
	//==============================================================================
	/**
	 * @param { object } draw - applyDrawPointLights 의 draw. (instanceBuffer 가 있는 것)
	 * @private
	 */
	releaseCellPointLights(draw) {
		const vertexArrays = draw.instanceBuffer.vertexArrays.get(draw.mesh);
		if (vertexArrays === undefined || vertexArrays.pointLightBuffer === null) {
			return;
		}
		vertexArrays.pointLightBuffer = null;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindVertexArray(draw.vertexArray);
		webGL2RenderingContext.disableVertexAttribArray(draw.instanceBuffer.layout.getPointLightLocation());
		webGL2RenderingContext.bindVertexArray(null);
	}

	//==============================================================================
	// 칸마다 점광을 고르고 달라졌으면 번호 버퍼 올리기. (applyCellPointLights 가 부른다)
	//==============================================================================
	/**
	 * @param { object } record - PointLightList.readRecord 의 칸.
	 * @param { object } cells - 인스턴스 버퍼의 pointLightCells.
	 * @param { object } list - 인스턴스 버퍼의 pointLightLists 의 칸. (values 는 칸마다 번호 넷과 인스턴스 수)
	 * @param { number } limit - 칸 하나가 받을 수의 한도.
	 * @param { boolean } isBoundsTrusted - 경계를 믿는지.
	 * @param { boolean } isBakedSkipped - 직접까지 구운 점광을 뺄지.
	 * @private
	 */
	uploadCellPointLights(record, cells, list, limit, isBoundsTrusted, isBakedSkipped) {
		const cellValues = cells.values;
		const cellCount = cells.count;
		const shiftX = cells.offset[0] - record.renderOrigin[0];
		const shiftY = cells.offset[1] - record.renderOrigin[1];
		const shiftZ = cells.offset[2] - record.renderOrigin[2];
		const instanceCells = cells.instanceCells !== undefined ? cells.instanceCells : null; // 인스턴스마다의 구역 번호. (뿌리기는 버퍼가 칸의 차례라 없다)
		const mapGeneration = instanceCells !== null ? cells.mapGeneration : -1;
		let isChanged = list.cellCount !== cellCount || list.mapGeneration !== mapGeneration;
		list.mapGeneration = mapGeneration;
		if (list.values.length < cellCount * POINT_LIGHT_CELL_VALUE_COUNT) {
			list.values = new System.Float32Array(cellCount * POINT_LIGHT_CELL_VALUE_COUNT * 2);
		}
		const values = list.values;
		const selectedValues = POINT_LIGHT_LIST_VALUES;
		list.cellCount = cellCount;
		list.instanceCount = 0;
		list.maximumCount = 0;
		for (let offset = 0; offset < cellCount * POINT_LIGHT_CELL_VALUE_COUNT; offset += POINT_LIGHT_CELL_VALUE_COUNT) {
			const selectedCount = PointLightList.selectPointLights(record, cellValues[offset] + shiftX, cellValues[offset + 1] + shiftY, cellValues[offset + 2] + shiftZ, cellValues[offset + 3], limit, isBoundsTrusted, isBakedSkipped);
			PointLightList.writeSelectedList(selectedValues, 0, selectedCount);
			for (let component = 0; component < 4; ++component) {
				isChanged = isChanged || values[offset + component] !== selectedValues[component];
				values[offset + component] = selectedValues[component];
			}
			isChanged = isChanged || values[offset + 4] !== cellValues[offset + 4];
			values[offset + 4] = cellValues[offset + 4];
			list.instanceCount += cellValues[offset + 4];
			list.maximumCount = System.Math.max(list.maximumCount, selectedCount);
		}
		if (!isChanged || list.instanceCount === 0) {
			return;
		}
		if (this.#pointLightListData.length < list.instanceCount * 4) {
			this.#pointLightListData = new System.Float32Array(list.instanceCount * 4);
		}
		const listData = this.#pointLightListData;
		let writeOffset = 0;
		for (let index = 0; instanceCells !== null && index < cells.instanceCount; ++index) {
			const offset = instanceCells[index] * POINT_LIGHT_CELL_VALUE_COUNT;
			for (let component = 0; component < 4; ++component) {
				listData[writeOffset + component] = values[offset + component];
			}
			writeOffset += 4;
		}
		for (let offset = 0; instanceCells === null && offset < cellCount * POINT_LIGHT_CELL_VALUE_COUNT; offset += POINT_LIGHT_CELL_VALUE_COUNT) {
			for (let index = 0; index < values[offset + 4]; ++index) {
				listData[writeOffset] = values[offset];
				listData[writeOffset + 1] = values[offset + 1];
				listData[writeOffset + 2] = values[offset + 2];
				listData[writeOffset + 3] = values[offset + 3];
				writeOffset += 4;
			}
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, list.buffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, listData, webGL2RenderingContext.DYNAMIC_DRAW, 0, writeOffset);
	}

	//==============================================================================
	// 셰이더를 든 재질 프로그램의 장면 빛 올리기. (같은 장면 빛, 같은 판, 같은 렌더 원점, 같은 빛 꼴이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { object } entry - 프로그램 칸.
	 * @param { ToonLightSet } lightSet - 빛 묶음.
	 * @param { number } [bakedLightMask] - 이 그리기가 구운 것으로 이미 받은 빛의 비트. (LightEnvironment.readBakedLightMask, 기본 0)
	 * @private
	 */
	uploadMeshLightUniforms(entry, lightSet, bakedLightMask = 0) {
		const lightEnvironment = lightSet.getLightEnvironment();
		const renderOrigin = this.getRenderOrigin();
		const lightUnitScale = lightSet.getLightResponse().getLightModel().isEnergyNormalized ? 1 : 0;
		if (entry.lightEnvironment === lightEnvironment && entry.lightVersion === lightEnvironment.getVersion() && entry.lightOrigin === renderOrigin && entry.lightUnitScale === lightUnitScale && entry.lightBakedMask === bakedLightMask) {
			return;
		}
		entry.lightEnvironment = lightEnvironment;
		entry.lightVersion = lightEnvironment.getVersion();
		entry.lightOrigin = renderOrigin;
		entry.lightUnitScale = lightUnitScale;
		entry.placedLightSerial = -1; // 여덟 칸 유니폼을 장면의 앞 점광으로 다시 쓴다. (applyDrawPointLights 가 다시 놓는다)
		entry.lightBakedMask = bakedLightMask;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderProgram = entry.program;
		uploadLightEnvironment(webGL2RenderingContext, shaderProgram, lightEnvironment, renderOrigin);
		clearBakedLightUniforms(webGL2RenderingContext, shaderProgram, bakedLightMask);
		webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("energyNormalized"), lightUnitScale);
		const sunRadianceLocation = shaderProgram.getUniformLocation("sunRadiance");
		if (sunRadianceLocation !== null) {
			// 옛 겉모습의 꼴 없는 그리기만 읽는다. (32 비트로 먼저 줄인 색에 π 를 곱한다)
			const sunColor = (bakedLightMask & BAKED_SUN_BIT) !== 0 ? BLACK_COLOR : lightEnvironment.getSunColor();
			webGL2RenderingContext.uniform3f(sunRadianceLocation, System.Math.fround(sunColor[0]) * LIGHT_COLOR_SCALE, System.Math.fround(sunColor[1]) * LIGHT_COLOR_SCALE, System.Math.fround(sunColor[2]) * LIGHT_COLOR_SCALE);
		}
		const fog = lightEnvironment.getFog();
		if (fog !== null) {
			webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("fogColor"), fog.color[0], fog.color[1], fog.color[2]);
			webGL2RenderingContext.uniform2f(shaderProgram.getUniformLocation("fogRange"), fog.startDistance, fog.endDistance);
		}
	}

	//==============================================================================
	// 셰이더를 든 재질의 미리 지을 요청 짓기. (그리기 줄이 담은 것 하나, 몸과 그림자 깊이, 모프 타깃이 있으면 모프를 넣은 것도)
	// - 몸은 지금 받는 그림자대로와, 아직 그림자를 받지 않았으면 해 그림자를 받는 것까지 짓는다. (불러오는 화면에서 그림자 판을 걸기 전에 불러도 첫 그리기가 끊기지 않게)
	//==============================================================================
	/**
	 * @param { object } item - 그리기 줄이 담은 것. (꼴을 푼 것)
	 * @param { boolean } isDissolved - 디졸브를 넣은 것을 지을지. (dissolveMode 를 준 것이면 줄이 넣은 것과 뺀 것을 둘 다 담는다)
	 * @param { boolean } isAmbientOcclusion - 모서리 어둠 몸도 지을지.
	 * @param { boolean } isAmbientOcclusionColored - 모서리 어둠의 색을 받을지.
	 * @returns { Array<object> } { request, material } 의 목록.
	 * @private
	 */
	readMeshPrewarmRequests(item, isDissolved, isAmbientOcclusion, isAmbientOcclusionColored) {
		const state = item.state;
		const material = state[DRAW_STATE_MATERIAL];
		const shader = material.getShader();
		const table = this.readMeshShaderTable(shader);
		const instanceLayout = item.instanceBuffer !== null ? item.instanceBuffer.layout : null;
		const lightEnvironment = (state[DRAW_STATE_LIGHT_SET] !== null ? state[DRAW_STATE_LIGHT_SET] : this.#lightSet).getLightEnvironment();
		const isAlphaTested = state[DRAW_STATE_ALPHA_CUTOFF] > 0;
		const isLodFaded = state[DRAW_STATE_LOD_FADE] < 1;
		const materialKeywordMask = this.readMeshDrawKeywordMask(shader, material, isAlphaTested, isDissolved, state[DRAW_STATE_IS_ALPHA_IGNORED], item.mesh.hasVertexColor === true);
		const plannedScene = this.readMeshPlannedScene(shader, material, materialKeywordMask, lightEnvironment, item.options.receivesShadow !== false, state[DRAW_STATE_SHADOW_EXTINCTION] > 0, instanceLayout === null ? lightEnvironment.readLightmap(item.options.lightmapIndex) : null);
		const indirectMode = plannedScene.indirectMode;
		const sceneKeywordMask = plannedScene.sceneKeywordMask | (isAmbientOcclusionColored ? table.ambientOcclusionColor : 0) | (item.isReflectionShare ? table.reflectionShare : 0);
		const sceneKeywordMaskList = [sceneKeywordMask];
		if (this.#isShadowEnabled && item.options.receivesShadow !== false && material.getReceivesShadow() && (sceneKeywordMask & table.shadow) === 0 && table.shadow !== 0) {
			const isPcss = this.#shadowFilter === ShadowFilter.pcss16 || this.#shadowFilter === ShadowFilter.pcss32;
			sceneKeywordMaskList.push(sceneKeywordMask | table.shadow | (this.#shadowFilter !== ShadowFilter.hard ? table.softShadow : 0) | (isPcss ? 0 : table.shadowCompare) | (state[DRAW_STATE_RECEIVES_CHARACTER_SHADOW] ? table.characterShadow : 0) | (state[DRAW_STATE_SHADOW_EXTINCTION] > 0 && this.#isShadowExtinctionEnabled ? table.shadowExtinction : 0));
		}
		// 반사 프로브를 건 장면이면 프로브를 비추는 몸도. (물체가 구역에 들 때 끊기지 않게, 찍기 전이면 찍은 뒤의 것으로 본다)
		if (table.reflectionProbe !== 0 && lightEnvironment.getReflectionProbes() !== null && lightEnvironment.isReflectionEnabled()) {
			const isBlending = lightEnvironment.isReflectionProbeBlending();
			const probeMask = table.reflectionProbe | (isBlending ? table.reflectionProbeBlending : 0) | (lightEnvironment.isReflectionProbeBoxProjection() ? table.reflectionProbeBoxProjection : 0);
			for (const mask of sceneKeywordMaskList.slice()) {
				sceneKeywordMaskList.push(this.limitMeshReflection(shader, material, materialKeywordMask, (isBlending ? mask : mask & ~table.environmentReflection) | probeMask));
			}
		}
		const requestList = [];
		const hasMorphTargets = item.mesh.morph !== undefined && item.mesh.morph !== null;
		for (const isMorphed of hasMorphTargets ? [false, true] : [false]) {
			if (state[DRAW_STATE_IS_BODY_DRAWN]) {
				for (const mask of sceneKeywordMaskList) {
					const samplerCount = material.getSamplerCount() + shader.readSamplerCount(materialKeywordMask, mask);
					if (samplerCount <= SHADER_MAXIMUM_SAMPLERS) {
						requestList.push({ request: this.createMeshProgramRequest(shader, material, instanceLayout, ShaderPass.forward, isMorphed, isLodFaded, false, isAmbientOcclusion && samplerCount < SHADER_MAXIMUM_SAMPLERS, materialKeywordMask, mask, indirectMode, lightEnvironment.isPointLightListed()), material: material });
						if (item.isSubsurfaceDrawn) {
							requestList.push({ request: this.createMeshProgramRequest(shader, material, instanceLayout, ShaderPass.subsurface, isMorphed, isLodFaded, false, isAmbientOcclusion && samplerCount < SHADER_MAXIMUM_SAMPLERS, materialKeywordMask, mask, indirectMode, lightEnvironment.isPointLightListed()), material: material });
						}
					}
				}
			}
			const isDefaultDepth = !isAlphaTested && !isDissolved && instanceLayout === null && !isMorphed && !isLodFaded && material.getVertexChunk() === "" && this.#defaultProgramSet !== null && shader.getName().startsWith("vanilla/");
			if ((item.castsShadow || item.castsCharacterShadow || item.isHairDepthDrawn) && !item.isTransparent && !isDefaultDepth) {
				const alphaKeywordMask = readMeshAlphaKeywordMask(shader) | table.vertexColor;
				requestList.push({ request: this.createMeshProgramRequest(shader, material, instanceLayout, ShaderPass.shadowCaster, isMorphed, isLodFaded, isAlphaTested, false, (isAlphaTested ? materialKeywordMask & alphaKeywordMask : 0) | (isDissolved ? table.dissolve : 0), 0), material: material });
			}
		}
		return requestList;
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스가 쓸 몸의 요청 짓기. (꼴 없는 그리기, 해 그림자 거르기 하나, 해 그림자는 받는 것으로, 프로브를 건 장면이면 프로브를 비추는 몸도)
	//==============================================================================
	/**
	 * @param { MaterialBase } material - 셰이더를 든 재질.
	 * @param { string } shadowFilter - 해 그림자 거르기. (ShadowFilter)
	 * @param { Lightmap | null } lightmap - 받을 라이트맵. (없으면 null)
	 * @returns { Array<object> } { request, material } 의 목록. (readMeshProgramEntry 에 넘긴다)
	 * @private
	 */
	readDirectBodyRequests(material, shadowFilter, lightmap) {
		this.writeTextureShadowInput(null, 0);
		const previousFilter = this.#shadowFilter;
		this.applyShadowFilter(shadowFilter);
		const shader = material.getShader();
		const table = this.readMeshShaderTable(shader);
		const lightEnvironment = this.#lightSet.getLightEnvironment();
		lightEnvironment.followQualitySettings();
		const materialKeywordMask = this.readMeshDrawKeywordMask(shader, material, false, false, material.getBlendMode() === null && material.isMeshAlphaIgnored(), false);
		const plannedScene = this.readMeshPlannedScene(shader, material, materialKeywordMask, lightEnvironment, true, false, lightmap);
		this.applyShadowFilter(previousFilter);
		const maskList = [plannedScene.sceneKeywordMask | table.plainDraw];
		if (table.reflectionProbe !== 0 && lightEnvironment.getReflectionProbes() !== null && lightEnvironment.isReflectionEnabled()) {
			const isBlending = lightEnvironment.isReflectionProbeBlending();
			const probeMask = table.reflectionProbe | (isBlending ? table.reflectionProbeBlending : 0) | (lightEnvironment.isReflectionProbeBoxProjection() ? table.reflectionProbeBoxProjection : 0);
			maskList.push(this.limitMeshReflection(shader, material, materialKeywordMask, (isBlending ? maskList[0] : maskList[0] & ~table.environmentReflection) | probeMask));
		}
		return maskList.map((mask) => {
			return { request: this.createMeshProgramRequest(shader, material, null, ShaderPass.forward, true, false, false, false, materialKeywordMask, mask, plannedScene.indirectMode, lightEnvironment.isPointLightListed()), material: material };
		});
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스가 쓸 그림자 깊이의 요청 짓기. (꼴 없는 그리기)
	//==============================================================================
	/**
	 * @param { MaterialBase } material - 셰이더를 든 재질.
	 * @returns { object } { request, material }. (readMeshProgramEntry 에 넘긴다)
	 * @private
	 */
	readDirectDepthRequest(material) {
		return { request: this.createMeshProgramRequest(material.getShader(), material, null, ShaderPass.shadowCaster, true, false, false, false, 0, this.readMeshShaderTable(material.getShader()).plainDraw), material: material };
	}

	//==============================================================================
	// 셰이더를 든 재질의 프로그램을 이미 지었는지. (맡겨 두고 끝나지 않은 것은 아니다)
	//==============================================================================
	/**
	 * @param { object } request - createMeshProgramRequest 의 결과.
	 * @returns { boolean } 지었으면 true.
	 * @private
	 */
	isMeshProgramBuilt(request) {
		return this.#meshPrograms.has(ShaderProgramCache.readProgramKey(request));
	}

	//==============================================================================
	// 셰이더를 든 재질의 프로그램 미리 짓기 맡기기. (병렬 컴파일이 있으면 맡기고 칸을 돌려주고, 없으면 그 자리에서 짓는다)
	//==============================================================================
	/**
	 * @param { Array<object> } meshRequestList - readMeshPrewarmRequests 의 결과를 모은 것.
	 * @param { boolean } isDeferred - 맡길지.
	 * @returns { Array<object> } 미리 짓기 칸. ({ meshRequest, material })
	 * @private
	 */
	startMeshPrewarm(meshRequestList, isDeferred) {
		const unitList = [];
		for (const { request, material } of meshRequestList) {
			const key = ShaderProgramCache.readProgramKey(request);
			if (this.#meshPrograms.has(key) || this.#programCache.hasPendingBuild(key)) {
				continue;
			}
			if (!isDeferred) {
				this.readMeshProgramEntry(request, material);
				continue;
			}
			try {
				this.#programCache.setPendingBuild(key, this.#programCache.startProgram(request.shader, request, true));
				unitList.push({ meshRequest: request, material: material });
			}
			catch (error) {
				// 컨텍스트를 잃은 탓 같은 것은 그릴 때 다시 짓고 알린다.
			}
		}
		return unitList;
	}

	//==============================================================================
	// 빛 설정. (해가 비추는 방향, 해의 색, 하늘색, 땅색, 모두 선형 색 0 ~, HDR 이면 1 을 넘어도 된다, 기본 빛 묶음)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - 해가 비추는 방향. ([x, y, z] 나 Vector3, 빛이 나아가는 쪽)
	 * @param { Array<number> } sunColor - 해의 선형 색.
	 * @param { Array<number> } skyColor - 위에서 오는 바탕빛의 선형 색.
	 * @param { Array<number> } groundColor - 아래에서 오는 바탕빛의 선형 색.
	 */
	setLight(sunDirection, sunColor, skyColor, groundColor) {
		this.#lightSet.setLight(sunDirection, sunColor, skyColor, groundColor);
	}

	//==============================================================================
	// 해가 비추는 방향 설정. (빛이 나아가는 쪽, ToonLightSet 머리말)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } sunDirection - 빛이 나아가는 방향. ([x, y, z] 나 Vector3, SkinnedModelRenderer.setSunDirection(x, y, z)은 반대로 면에서 해 쪽이라 부호를 뒤집는다)
	 */
	setSunDirection(sunDirection) {
		this.#lightSet.setSunDirection(sunDirection);
	}

	//==============================================================================
	// 해가 비추는 방향 반환. (ShadowMap.updateLightMatrix 에 넘긴다)
	//==============================================================================
	/**
	 * @returns { Array<number> } 해가 비추는 방향. ([x, y, z])
	 */
	getSunDirection() {
		return this.#lightSet.getSunDirection();
	}

	//==============================================================================
	// 채움 빛 설정. (빛이 나아가는 방향과 선형 색)
	//==============================================================================
	/**
	 * @param { Array<number> | Vector3 } fillDirection - 빛이 나아가는 방향. ([x, y, z] 나 Vector3)
	 * @param { Array<number> } fillColor - 선형 색. (0 이면 없음)
	 */
	setFillLight(fillDirection, fillColor) {
		this.#lightSet.setFillLight(fillDirection, fillColor);
	}

	//==============================================================================
	// 림 빛 설정. (ToonLightSet.setRimLight)
	//==============================================================================
	/**
	 * @param { Array<number> } rimColor - 더할 선형 색.
	 * @param { number } rimPower - 거듭제곱. (0 이면 없음)
	 * @param { number } [rimFeather] - 0 단단한 테 ~ 1 부드러운 테. (기본 1)
	 * @param { number } [rimLightMask] - 1 이면 해를 받는 쪽에만. (기본 0)
	 */
	setRimLight(rimColor, rimPower, rimFeather = 1, rimLightMask = 0) {
		this.#lightSet.setRimLight(rimColor, rimPower, rimFeather, rimLightMask);
	}

	//==============================================================================
	// 림 들기 설정. (ToonLightSet.setRimLift)
	//==============================================================================
	/**
	 * @param { number } rimLift - 림의 1 - N.V 에 더할 값. (0 이면 끔)
	 * @example <caption>면 전체에 옅게 드는 림</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setRimLight([0.3, 0.35, 0.5], 3);
	 * renderer.setRimLift(0.3);
	 */
	setRimLift(rimLift) {
		this.#lightSet.setRimLift(rimLift);
	}

	//==============================================================================
	// 하이라이트 설정. (ToonLightSet.setSpecular)
	//==============================================================================
	/**
	 * @param { number } specularStrength - 세기. (0 이면 없음)
	 * @param { number } [specularExponent] - 블린 퐁 지수. (기본 48)
	 * @param { number } [specularFeather] - 0 단단한 점 ~ 1 부드러운 빛. (기본 0)
	 * @param { Array<number> } [specularColor] - 선형 색. (기본 흰색)
	 */
	setSpecular(specularStrength, specularExponent = 48, specularFeather = 0, specularColor = [1, 1, 1]) {
		this.#lightSet.setSpecular(specularStrength, specularExponent, specularFeather, specularColor);
	}

	//==============================================================================
	// 점광과 스포트라이트 설정. (ToonLightSet.setPointLights)
	//==============================================================================
	/**
	 * @param { Array<object> } pointLights - ToonLightSet.setPointLights 의 꼴.
	 */
	setPointLights(pointLights) {
		this.#lightSet.setPointLights(pointLights);
	}

	//==============================================================================
	// 점광 수의 한도 설정. (ToonLightSet.setPointLightLimit)
	//==============================================================================
	/**
	 * @param { number } pointLightLimit - 받을 점광 수. (0 ~ TOON_MAXIMUM_POINT_LIGHTS)
	 */
	setPointLightLimit(pointLightLimit) {
		this.#lightSet.setPointLightLimit(pointLightLimit);
	}

	//==============================================================================
	// 그늘 셋 설정. (ToonLightSet.setShade, 유니티 툰 셰이더의 바탕, 1 차 그늘, 2 차 그늘)
	//==============================================================================
	/**
	 * @param { object } shade - 바탕에서 1 차, 2 차 그늘로 넘어가는 문턱, 부드러움, 색. ({ step, feather, color, secondStep, secondFeather, secondColor, isHalfLambert })
	 * @example <caption>밝은 피부와 그늘 두 단계를 단단하게 가르기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShade({ step: 0.55, feather: 0.01, color: [0.85, 0.62, 0.6], secondStep: 0.25, secondFeather: 0.01, secondColor: [0.6, 0.42, 0.45], isHalfLambert: true });
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 32, 20), Matrix4.createIdentity(), "#f8e0d0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 */
	setShade(shade) {
		this.#lightSet.setShade(shade);
	}

	//==============================================================================
	// 그늘 램프 설정. (ToonLightSet.setShadeRamp)
	//==============================================================================
	/**
	 * @param { Array<number> } positions - 칸마다의 자리.
	 * @param { Array<Array<number>> } colors - 칸마다의 선형 배.
	 * @param { Array<number> } feathers - 칸마다의 부드러움.
	 * @param { boolean } isHalfLambert - 반 램버트로 셀지.
	 * @example <caption>세 칸 그늘 램프를 기본 빛 묶음에 주기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadeRamp([0, 0.4, 0.62], [[0.3, 0.3, 0.45], [0.62, 0.6, 0.75], [1, 1, 1]], [0, 0.05, 0.02], true);
	 * const shadeRamp = renderer.getLightSet().getShadeRamp();
	 * if (shadeRamp.positions.length !== 3) {
	 * 	throw new Error("ramp not set");
	 * }
	 */
	setShadeRamp(positions, colors, feathers, isHalfLambert) {
		this.#lightSet.setShadeRamp(positions, colors, feathers, isHalfLambert);
	}

	//==============================================================================
	// 그늘 램프 끄기. (부드러운 램버트)
	//==============================================================================
	clearShadeRamp() {
		this.#lightSet.clearShadeRamp();
	}

	//==============================================================================
	// 고른 칸 설정. (ToonLightSet.setBandCount, 0 이면 부드럽게)
	//==============================================================================
	/**
	 * @param { number } bandCount - 칸 수.
	 */
	setBandCount(bandCount) {
		this.#lightSet.setBandCount(bandCount);
	}

	//==============================================================================
	// 회색 칸 램프 설정. (ToonLightSet.setBandRamp)
	//==============================================================================
	/**
	 * @param { Array<number> } thresholds - 오름차순 문턱.
	 * @param { Array<number> } values - 칸마다의 받는 몫.
	 * @param { boolean } isHalfLambert - 반 램버트로 셀지.
	 * @example <caption>그늘, 중간, 빛 세 칸의 회색 램프</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setBandRamp([0.3, 0.7], [0.35, 0.7, 1], false);
	 * renderer.setRimLight([0.4, 0.4, 0.5], 4, 0, 1);
	 * renderer.setSpecular(0.5, 32, 0);
	 */
	setBandRamp(thresholds, values, isHalfLambert) {
		this.#lightSet.setBandRamp(thresholds, values, isHalfLambert);
	}

	//==============================================================================
	// 램프 텍스처 설정. (ToonLightSet.setRampTexture, null 이면 칸으로)
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } rampTexture - createTexture 로 지은 램프 텍스처나 null.
	 * @param { boolean } [isHalfLambert] - 반 램버트로 셀지. (기본 true)
	 * @param { object } [options] - { rowCount (확산 줄 수, 기본 1), hasSpecularRows (확산 줄 아래에 같은 수의 반사 줄이 있는지, 기본 false) } (ToonLightSet.setRampTexture)
	 * @example <caption>네 칸 램프 텍스처로 그늘 색을 주고 다시 칸으로 돌리기</caption>
	 * import { ToonRenderer, MeshBuilder, createTorusGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const rampData = new Uint8Array([60, 50, 110, 255, 110, 100, 160, 255, 200, 185, 215, 255, 255, 255, 255, 255]);
	 * const rampTexture = renderer.createTexture({ width: 4, height: 1, data: rampData }, { isMipmapped: false, isRepeated: false, isFiltered: false });
	 * renderer.setRampTexture(rampTexture, true);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createTorusGeometry(0.4, 0.15, 16, 32), Matrix4.createIdentity(), "#ffffff", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * renderer.setRampTexture(null);
	 * renderer.deleteTexture(rampTexture);
	 * @example <caption>확산 두 줄과 반사 두 줄의 램프 텍스처로 그리기마다 줄 고르기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const rampData = new Uint8Array(4 * 4 * 4);
	 * for (let row = 0; row < 4; ++row) {
	 * 	for (let column = 0; column < 4; ++column) {
	 * 		const value = 60 + column * 60;
	 * 		rampData.set([value, row === 1 ? 90 : value, row >= 2 ? 255 : value, 255], (row * 4 + column) * 4);
	 * 	}
	 * }
	 * const rampTexture = renderer.createTexture({ width: 4, height: 4, data: rampData }, { isMipmapped: false, isRepeated: false, isFiltered: false });
	 * renderer.setRampTexture(rampTexture, true, { rowCount: 2, hasSpecularRows: true });
	 * renderer.setSpecular(0.6, 32, 0);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#ffffff");
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-0.6, 0, 0), { rampRow: 0 });
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0.6, 0, 0), { rampRow: 1 });
	 * renderer.endFrame();
	 * renderer.setRampTexture(null);
	 * renderer.deleteTexture(rampTexture);
	 */
	setRampTexture(rampTexture, isHalfLambert = true, options = undefined) {
		this.#lightSet.setRampTexture(rampTexture, isHalfLambert, options);
	}

	//==============================================================================
	// 반사 램프 설정. (ToonLightSet.setSpecularRamp, 칸마다 자리, 선형 색, 부드러움, 2 ~ TOON_MAXIMUM_SPECULAR_RAMP_STEPS 칸)
	//==============================================================================
	/**
	 * @param { object } specularRamp - { positions, colors, feathers } (그늘 램프 칸과 같은 꼴, 둘보다 적으면 비운다)
	 * @example <caption>하이라이트를 어두운 띠, 주황, 흰색 세 칸 램프로 그리기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setSpecular(0.8, 24, 0);
	 * renderer.setSpecularRamp({ positions: [0, 0.4, 0.75], colors: [[0, 0, 0], [1, 0.55, 0.2], [1, 1, 1]], feathers: [0, 0.05, 0.02] });
	 * renderer.clearSpecularRamp();
	 */
	setSpecularRamp(specularRamp) {
		this.#lightSet.setSpecularRamp(specularRamp);
	}

	//==============================================================================
	// 반사 램프 비우기. (ToonLightSet.clearSpecularRamp, 하이라이트는 0.5 문턱과 하이라이트 색)
	//==============================================================================
	clearSpecularRamp() {
		this.#lightSet.clearSpecularRamp();
	}

	//==============================================================================
	// 림 그늘 설정. (ToonLightSet.setRimShade, 가장자리의 확산에 색을 곱한다, 세기가 0 이하면 없음)
	//==============================================================================
	/**
	 * @param { Array<number> } color - 곱할 선형 색. [r, g, b]
	 * @param { number } strength - 세기. (0 ~ 1, 0 이면 없음)
	 * @param { number } [border] - 그늘이 갈리는 프레넬 값. (기본 0.5)
	 * @param { number } [feather] - 경계의 반 너비. (기본 0.1)
	 * @param { number } [fresnelPower] - 프레넬 거듭제곱. (기본 1)
	 * @param { number } [normalStrength] - 노멀 맵을 따르는 몫. (기본 1)
	 * @example <caption>림 그늘과 역광을 함께 건 해가 뒤에 있는 장면</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.6, 32, 16), Matrix4.createIdentity(), "#e0c0a0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setLight([0.2, -0.3, 1], [1, 0.95, 0.9], [0.35, 0.4, 0.5], [0.15, 0.12, 0.1]);
	 * renderer.setRimShade([0.3, 0.3, 0.45], 0.7, 0.5, 0.1, 1.5);
	 * renderer.setBacklight({ color: [1, 0.75, 0.5], border: 0.4, feather: 0.06 });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * renderer.setRimShade([0.5, 0.5, 0.5], 0);
	 * renderer.setBacklight({});
	 * renderer.deleteMesh(mesh);
	 */
	setRimShade(color, strength, border = 0.5, feather = 0.1, fresnelPower = 1, normalStrength = 1) {
		this.#lightSet.setRimShade(color, strength, border, feather, fresnelPower, normalStrength);
	}

	//==============================================================================
	// 역광 설정. (ToonLightSet.setBacklight, 해가 뒤에 있을 때 가장자리에 드는 빛, 주지 않은 칸은 기본값)
	//==============================================================================
	/**
	 * @param { object } backlight - { color, border, feather, directivity, viewInfluence, receivesShadow, isBackfaceDisabled } (ToonLightResponse.setBacklight)
	 */
	setBacklight(backlight) {
		this.#lightSet.setBacklight(backlight);
	}

	//==============================================================================
	// 빛 꼴 설정. ({ isEnergyNormalized })
	//==============================================================================
	/**
	 * @param { object } lightModel - { isEnergyNormalized } (true 면 바탕색 x 빛을 π 로 나눈다)
	 * @example <caption>물리 빛 세기로 해와 점광 주기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setLightModel({ isEnergyNormalized: true });
	 * renderer.setLight([-0.3, -1, -0.4], [3.14, 3.0, 2.8], [0.4, 0.45, 0.55], [0.2, 0.18, 0.16]);
	 * renderer.setPointLights([{ position: [0, 2, 1], color: [1, 0.8, 0.6], intensity: 30, range: 8 }]);
	 */
	setLightModel(lightModel) {
		this.#lightSet.setLightModel(lightModel);
	}

	//==============================================================================
	// 바깥선 색 설정. (sRGB 0 ~ 1 과 알파)
	//==============================================================================
	/**
	 * @param { Array<number> } outlineColor - [r, g, b, a] (sRGB 0 ~ 1 과 알파)
	 */
	setOutlineColor(outlineColor) {
		this.#outlineColor = outlineColor.slice();
		this.markFrameChanged();
	}

	//==============================================================================
	// 껍데기 바깥선의 거리 배 설정. (기준 거리에서 지은 굵기, 멀면 그만큼 굵게 밀어 화면 굵기를 맞춘다, 배는 가장 작은 것과 큰 것 사이, 기준 거리 0 이면 끔)
	// - 원근 카메라에서만 건다. 꼭짓점마다 카메라까지의 거리 / 기준 거리 를 굵기에 곱한다. (길티기어 Xrd 처럼 거리와 상관없이 비슷한 화면 굵기)
	//==============================================================================
	/**
	 * @param { number } referenceDistance - 지은 굵기 그대로인 거리. (0 이면 끔)
	 * @param { number } [minimumScale] - 가장 작은 배. (기본 0.5)
	 * @param { number } [maximumScale] - 가장 큰 배. (기본 4)
	 * @example <caption>6 미터에서 지은 굵기로 화면 굵기 맞추기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setOutlineDistanceScale(6, 0.4, 3);
	 */
	setOutlineDistanceScale(referenceDistance, minimumScale = 0.5, maximumScale = 4) {
		this.#outlineDistanceScale = [System.Math.max(0, referenceDistance), System.Math.max(0, minimumScale), System.Math.max(System.Math.max(0, minimumScale), maximumScale)];
		this.markFrameChanged();
	}

	//==============================================================================
	// 껍데기 바깥선이 멀면 사라지는 거리 설정. (가까운 거리 이하는 지은 굵기, 먼 거리 이상은 0, 사이는 smoothstep, 먼 거리가 가까운 거리 이하면 끔)
	// - 유니티 툰 셰이더의 Nearest Distance, Farthest Distance 와 같은 꼴이다. 모형 행렬의 자리에서 카메라까지의 거리로 본다. (원근만)
	//==============================================================================
	/**
	 * @param { number } nearDistance - 지은 굵기 그대로인 거리.
	 * @param { number } farDistance - 굵기가 0 이 되는 거리.
	 * @example <caption>20 미터 밖에서 껍데기 바깥선이 사라지게</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setOutlineFadeDistance(8, 20);
	 */
	setOutlineFadeDistance(nearDistance, farDistance) {
		this.#outlineFadeDistance = [System.Math.max(0, nearDistance), System.Math.max(0, farDistance)];
		this.markFrameChanged();
	}

	//==============================================================================
	// 껍데기 바깥선이 사라지는 거리 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [가까운 거리, 먼 거리]
	 */
	getOutlineFadeDistance() {
		return this.#outlineFadeDistance.slice();
	}

	//==============================================================================
	// 받을 점광과 스포트라이트 그림자 설정. (ShadowAtlas 나 null, 세기 0 ~ 1, 아틀라스는 기본 빛 묶음의 점광 목록으로 지은 것)
	// - 기본 빛 묶음의 장면 빛에 건다. (LightEnvironment.setShadowAtlas 와 같다, 장면 빛에 바로 걸어도 다음 beginFrame 이 읽는다)
	// - 한 번만 걸면 된다. ShadowAtlas.updateLights 로 빛을 옮기거나 칸 나눔과 해상도를 바꾸면 beginFrame 이 따라간다. (빛의 자리는 깊이를 마지막으로 그린 때의 것)
	//==============================================================================
	/**
	 * @param { object | null } shadowAtlas - ShadowAtlas 나 null.
	 * @param { number } [strength] - 그림자 세기. (기본 1)
	 * @example <caption>스포트라이트 그림자를 아틀라스로 받기</caption>
	 * import { ToonRenderer, ShadowAtlas } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * renderer.setPointLights([{ position: [0, 3, 0], color: [1, 0.9, 0.8], intensity: 4, range: 8, direction: [0, -1, 0], innerConeAngle: 0.3, outerConeAngle: 0.6, castsShadow: true }]);
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024);
	 * shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
	 * renderer.setLocalShadows(shadowAtlas, 0.8);
	 * renderer.setLocalShadows(null);
	 */
	setLocalShadows(shadowAtlas, strength = 1) {
		const lightEnvironment = this.#lightSet.getLightEnvironment();
		lightEnvironment.setShadowAtlas(shadowAtlas, strength);
		this.#receivedShadowVersion = lightEnvironment.getShadowVersion();
		this.applyLocalShadowInput(shadowAtlas, strength);
	}

	//==============================================================================
	// 받을 점광 그림자 입력 짓기. (setLocalShadows 와 장면 빛의 아틀라스가 바뀐 beginFrame)
	//==============================================================================
	/**
	 * @param { object | null } shadowAtlas - ShadowAtlas 나 null.
	 * @param { number } strength - 그림자 세기.
	 * @private
	 */
	applyLocalShadowInput(shadowAtlas, strength) {
		this.markFrameChanged();
		if (shadowAtlas === null) {
			this.#localShadowInput = null;
			return;
		}
		this.#localShadowInput = { shadowAtlas: shadowAtlas, receivedVersion: 0, depthTexture: null, lights: null, gridSize: 1, tileSize: 1, texelSize: 1, strength: System.Math.max(0, System.Math.min(1, strength)) };
		this.writeLocalShadowInputValues(this.#localShadowInput);
	}

	//==============================================================================
	// 받을 점광 그림자 입력에 아틀라스의 값 쓰기. (빛과 칸 나눔은 깊이를 마지막으로 그린 때의 것, 받을 때와 아틀라스의 값이 바뀐 beginFrame)
	//==============================================================================
	/**
	 * @param { object } localShadowInput - setLocalShadows 의 입력.
	 * @private
	 */
	writeLocalShadowInputValues(localShadowInput) {
		const shadowAtlas = localShadowInput.shadowAtlas;
		const receivedLayout = shadowAtlas.getReceivedLayout();
		const resolution = shadowAtlas.getResolution();
		localShadowInput.receivedVersion = shadowAtlas.getReceivedVersion();
		localShadowInput.depthTexture = shadowAtlas.getDepthTexture();
		localShadowInput.lights = receivedLayout.lights;
		localShadowInput.gridSize = receivedLayout.gridSize;
		localShadowInput.tileSize = receivedLayout.tileSize / resolution;
		localShadowInput.texelSize = 1 / resolution;
	}

	//==============================================================================
	// 빛 색 쓰기 설정. (ToonLightSet.setLightColorUsage)
	//==============================================================================
	/**
	 * @param { object } lightColorUsage - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 참 거짓이나 0 ~ 1 수. (주지 않은 것은 그대로)
	 * @example <caption>림과 껍데기 바깥선은 해의 색에 물들지 않게</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setLightColorUsage({ rim: false, outline: false });
	 */
	setLightColorUsage(lightColorUsage) {
		this.#lightSet.setLightColorUsage(lightColorUsage);
	}

	//==============================================================================
	// 빛 색 쓰기를 0 ~ 1 수로 설정. (ToonLightSet.setLightColorUsageAmount)
	//==============================================================================
	/**
	 * @param { object } lightColorUsageAmount - { base, shade, highlight, rim, shadeRim, matcap, angelRing, outline } 의 0 ~ 1 수. (주지 않은 것은 그대로)
	 * @example <caption>그늘과 바깥선은 해의 색을 반만 받게</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setLightColorUsageAmount({ shade: 0.5, outline: 0.5 });
	 */
	setLightColorUsageAmount(lightColorUsageAmount) {
		this.#lightSet.setLightColorUsageAmount(lightColorUsageAmount);
	}

	//==============================================================================
	// 빛 세기 막기 설정. (ToonLightSet.setLightIntensityLimited)
	//==============================================================================
	/**
	 * @param { boolean } isLimited - true 면 빛마다 받은 몫을 1 로 막는다. (기본 true)
	 * @example <caption>HDR 블룸에 쓰려고 센 해를 막지 않기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setLight([-0.4, -1, -0.3], [3, 2.8, 2.6], [0.4, 0.45, 0.55], [0.2, 0.18, 0.16]);
	 * renderer.setLightIntensityLimited(false);
	 */
	setLightIntensityLimited(isLimited) {
		this.#lightSet.setLightIntensityLimited(isLimited);
	}

	//==============================================================================
	// 그늘 쪽 림 빛 설정. (ToonLightSet.setShadeRimLight)
	//==============================================================================
	/**
	 * @param { Array<number> } shadeRimColor - 더할 선형 색.
	 * @param { number } shadeRimPower - 거듭제곱. (0 이면 없음)
	 * @example <caption>해와 등진 쪽에 푸른 테</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadeRimLight([0.18, 0.3, 0.62], 2.2);
	 */
	setShadeRimLight(shadeRimColor, shadeRimPower) {
		this.#lightSet.setShadeRimLight(shadeRimColor, shadeRimPower);
	}

	//==============================================================================
	// 껍데기 바깥선의 거리 배 반환.
	//==============================================================================
	/**
	 * @returns { Array<number> } [기준 거리, 가장 작은 배, 가장 큰 배]
	 */
	getOutlineDistanceScale() {
		return this.#outlineDistanceScale.slice();
	}

	//==============================================================================
	// HDR 출력 설정. (true 면 감마를 걸지 않은 선형 색을 낸다)
	//==============================================================================
	/**
	 * @param { boolean } isHdrOutput - true 면 감마를 걸지 않은 선형 색을 낸다.
	 */
	setHdrOutput(isHdrOutput) {
		this.#isHdrOutput = isHdrOutput;
		this.markFrameChanged();
	}

	//==============================================================================
	// HDR 출력인지 반환. (setHdrOutput 의 값)
	//==============================================================================
	/**
	 * @returns { boolean } 감마를 걸지 않은 선형 색을 내면 true.
	 * @example <caption>후처리 뒤 자리에서 잠깐 화면 색으로 그리고 되돌리기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setHdrOutput(true);
	 * const isHdrOutput = renderer.isHdrOutput();
	 * renderer.setHdrOutput(false);
	 * renderer.setHdrOutput(isHdrOutput);
	 */
	isHdrOutput() {
		return this.#isHdrOutput;
	}

	//==============================================================================
	// 받을 그림자 설정. (ShadowMap 이나 null, 세기 0 ~ 1)
	// - 기본 빛 묶음의 장면 빛에 건다. (LightEnvironment.setShadowMap 과 같다, 장면 빛에 바로 걸어도 다음 beginFrame 이 읽는다)
	// - 한 번만 걸면 된다. ShadowMap 의 빛 행렬(updateLightMatrix, updateCharacterLightMatrix, fitCharacterLightMatrix), 치우침, 빛 각반지름, 해상도, 캐릭터 칸을 바꾸면 beginFrame 이 따라간다.
	//   빛 행렬은 깊이를 마지막으로 그린 때의 것으로 읽는다. 빛을 옮기고 깊이를 다시 그리지 않은 프레임에도 그림자가 어긋나지 않는다.
	//==============================================================================
	/**
	 * @param { object | null } shadowMap - 받을 ShadowMap. (null 이면 그림자를 받지 않는다)
	 * @param { number } [strength] - 그림자 세기 0 ~ 1. (기본 0.6)
	 * @example <caption>그림자를 받되 공중의 빛 구슬은 받지 않게 하기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, ShadowMap, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.3, 20, 14), Matrix4.createIdentity(), "#ffe080", { glow: 1, hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 512);
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.3, -1, -0.2), 4, 0.5, 20);
	 * renderer.setShadow(shadowMap, 0.8);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0, 1, 0), { receivesShadow: false });
	 * renderer.endFrame();
	 * renderer.setShadow(null);
	 * @example <caption>한 번만 걸고 프레임마다 해를 돌리기</caption>
	 * import { ToonRenderer, DrawQueue3D, MeshBuilder, createBoxGeometry, ShadowMap, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(6, 0.2, 6), Matrix4.createTranslation(0, -0.1, 0), "#a0b0a0", { hasOutline: false });
	 * builder.addPart(createBoxGeometry(0.6, 1.2, 0.6), Matrix4.createTranslation(0, 0.6, 0), "#e0b080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 50);
	 * camera.lookAt(Vector3.create(0, 5, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * renderer.setShadow(shadowMap, 0.8);
	 * const queue = new DrawQueue3D();
	 * for (let frameIndex = 0; frameIndex < 3; ++frameIndex) {
	 * 	const angle = frameIndex * 0.3;
	 * 	shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(Math.sin(angle), -1, -Math.cos(angle)), 5, 0.5, 30);
	 * 	queue.clear();
	 * 	queue.addMesh(mesh, Matrix4.createIdentity());
	 * 	queue.drawShadows(renderer, shadowMap);
	 * 	queue.draw(renderer, camera);
	 * }
	 * shadowMap.destroy();
	 */
	setShadow(shadowMap, strength = 0.6) {
		const lightEnvironment = this.#lightSet.getLightEnvironment();
		lightEnvironment.setShadowMap(shadowMap, strength);
		this.#receivedShadowVersion = lightEnvironment.getShadowVersion();
		this.applyShadowInput(shadowMap, strength);
	}

	//==============================================================================
	// 받을 해 그림자 입력 짓기. (setShadow 와 장면 빛의 판이 바뀐 beginFrame)
	//==============================================================================
	/**
	 * @param { object | null } shadowMap - ShadowMap 이나 null.
	 * @param { number } strength - 그림자 세기.
	 * @private
	 */
	applyShadowInput(shadowMap, strength) {
		this.markFrameChanged();
		if (shadowMap === null) {
			this.#shadowInput = null;
			return;
		}
		this.#shadowInput = { shadowMap: shadowMap, receivedVersion: 0, depthTexture: null, strength: strength, characterInput: null, ...createShadowRegionInput() };
		this.writeShadowInputValues(this.#shadowInput);
	}

	//==============================================================================
	// 받을 해 그림자 입력에 판의 값 쓰기. (받을 때와 판의 값이 바뀐 beginFrame, 있던 객체를 다시 쓴다)
	// - 빛 행렬과 바탕은 깊이를 마지막으로 그린 때의 것이다. (ShadowMap.getReceivedLight) 치우침과 거르기 값은 다음에 읽을 때 셈한다.
	//==============================================================================
	/**
	 * @param { object } shadowInput - setShadow 의 입력.
	 * @private
	 */
	writeShadowInputValues(shadowInput) {
		const shadowMap = shadowInput.shadowMap;
		const isDepthTextureChanged = shadowInput.depthTexture !== shadowMap.getDepthTexture();
		shadowInput.receivedVersion = shadowMap.getReceivedVersion();
		shadowInput.depthTexture = shadowMap.getDepthTexture();
		writeShadowRegionInput(shadowInput, shadowMap, shadowMap.getReceivedLight(), shadowMap.getResolution());
		// 캐릭터 칸. (칸이 있는 판만, 장면 칸과 같은 꼴로 그 칸의 행렬과 텍셀 크기를 쥔다)
		const characterResolution = shadowMap.getCharacterResolution();
		if (characterResolution <= 0) {
			shadowInput.characterInput = null;
			return;
		}
		if (shadowInput.characterInput === null) {
			shadowInput.characterInput = { regions: null, relativeElements: null, relativeOrigin: null, ...createShadowRegionInput() };
		}
		const characterInput = shadowInput.characterInput;
		writeShadowRegionInput(characterInput, shadowMap, shadowMap.getReceivedCharacterLight(), characterResolution);
		characterInput.relativeOrigin = null;
		if (isDepthTextureChanged) {
			characterInput.regions = shadowMap.readShadowRegions(); // 칸 자리는 깊이 텍스처를 다시 지을 때만 바뀐다.
		}
	}

	//==============================================================================
	// 해 그림자 거르기 설정. (ShadowFilter, 처음 pcf3x3)
	// - hard 는 비교 읽기 한 번(하드웨어 쌍선형 비교, 유니티 URP 부드러운 그림자 끔), pcf3x3 은 3x3 PCF, pcss16 과 pcss32 는 PCSS(가린 것 찾기와 거르기 16, 32 탭)다.
	// - 거르기마다 셰이더 변형이 다르다. (readProgramSources 의 빛 낱말 softShadow, shadowCompare) 처음 쓰는 거르기는 변형을 짓는 동안 기본 몸(3x3 PCF)으로 그린다.
	// - 치우침 반지름도 거르기를 따른다. (readShadowFilterRadius, hard 1 텍셀, 나머지 1.5 텍셀)
	// - PCSS 빛 크기는 ShadowMap.setLightAngularRadius 다. 점광과 스포트라이트 그림자(아틀라스)는 거르기와 상관없이 3x3 PCF 다.
	// - 부르면 품질 항목 shadowFilter 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { string } shadowFilter - ShadowFilter. (모르는 값이면 pcf3x3)
	 * @example <caption>해 그림자를 PCSS 32 로</caption>
	 * import { ToonRenderer, ShadowFilter } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowFilter(ShadowFilter.pcss32);
	 * console.log(renderer.getShadowFilter());
	 */
	setShadowFilter(shadowFilter) {
		this.#isShadowFilterQualityFollowing = false;
		this.applyShadowFilter(shadowFilter);
	}

	//==============================================================================
	// 해 그림자 거르기 걸기. (따름을 건드리지 않는다, setShadowFilter 와 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { string } shadowFilter - ShadowFilter.
	 * @private
	 */
	applyShadowFilter(shadowFilter) {
		const nextShadowFilter = System.Object.values(ShadowFilter).includes(shadowFilter) ? shadowFilter : ShadowFilter.pcf3x3;
		if (nextShadowFilter === this.#shadowFilter) {
			return;
		}
		this.#shadowFilter = nextShadowFilter;
		this.markFrameChanged();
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
	// 해 그림자 받기 설정. (끄면 setShadow 로 받은 그림자를 그대로 두고 읽지 않는다, 유니티 URP 의 Main Light Cast Shadows 끔)
	// - ToonDrawQueue.drawShadows 도 이 값을 보고 드리우개 패스를 건너뛴다.
	// - 부르면 품질 항목 shadowEnabled 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지.
	 * @example <caption>해 그림자 받기를 잠시 끄기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowEnabled(false);
	 * console.log(renderer.isShadowEnabled());
	 */
	setShadowEnabled(isEnabled) {
		this.#isShadowEnabledQualityFollowing = false;
		this.applyShadowEnabled(isEnabled === true);
	}

	//==============================================================================
	// 해 그림자 받기 걸기. (따름을 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지.
	 * @private
	 */
	applyShadowEnabled(isEnabled) {
		if (isEnabled === this.#isShadowEnabled) {
			return;
		}
		this.#isShadowEnabled = isEnabled;
		this.markFrameChanged();
	}

	//==============================================================================
	// 해 그림자를 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true.
	 */
	isShadowEnabled() {
		return this.#isShadowEnabled;
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자 받기 설정. (끄면 setLocalShadows 로 받은 아틀라스를 그대로 두고 읽지 않는다, 유니티 URP 의 Additional Lights Cast Shadows 끔)
	// - ToonDrawQueue.drawLocalShadows 도 이 값을 보고 드리우개 패스를 건너뛴다.
	// - 부르면 품질 항목 localShadowEnabled 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지.
	 * @example <caption>점광 그림자 받기를 끄기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setLocalShadowEnabled(false);
	 * console.log(renderer.isLocalShadowEnabled());
	 */
	setLocalShadowEnabled(isEnabled) {
		this.#isLocalShadowEnabledQualityFollowing = false;
		this.applyLocalShadowEnabled(isEnabled === true);
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자 받기 걸기. (따름을 건드리지 않는다)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 받을지.
	 * @private
	 */
	applyLocalShadowEnabled(isEnabled) {
		if (isEnabled === this.#isLocalShadowEnabled) {
			return;
		}
		this.#isLocalShadowEnabled = isEnabled;
		this.markFrameChanged();
	}

	//==============================================================================
	// 점광과 스포트라이트 그림자를 받는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true.
	 */
	isLocalShadowEnabled() {
		return this.#isLocalShadowEnabled;
	}

	//==============================================================================
	// 그림자 꿰뚫음 켜고 끄기. (끄면 그리기 꼴의 shadowExtinction 을 무시하고 보통 그림자로 그린다)
	// - 부르면 품질 항목 shadowPenetration 을 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 걸지. (처음 참)
	 * @example <caption>품질 단계와 상관없이 그림자 꿰뚫음 끄기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowExtinctionEnabled(false);
	 * console.log(renderer.isShadowExtinctionEnabled());
	 */
	setShadowExtinctionEnabled(isEnabled) {
		this.#isShadowExtinctionQualityFollowing = false;
		this.#isShadowExtinctionEnabled = isEnabled === true;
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
	// 덜어 낼 기능 설정. (품질 항목 toonFeatureMask 와 같은 값, 언리얼 r.MaterialQualityLevel 처럼 셰이더 갈래를 덜어 낸 변형으로 그린다)
	// - 값 = 그리기 낱말 비트 x 4194304 + 빛 낱말 비트. (getShader() 의 readMaterialKeywordMask 와 readSceneKeywordMask 로 짓는다, readFeatureQualityMask)
	// - 덜어 낸 갈래는 그 그리기가 켜도 셰이더에서 빠진다. alphaTest 와 dissolve(녹은 자리를 버리는 문), 받는 그림자 판이 정하는 characterShadow, 해 그림자 거르기 두 비트(softShadow, shadowCompare)는 덜지 않는다.
	// - 기대는 갈래도 같이 덜어 getFeatureQualityMask 값에 든다. (매트캡을 덜면 matcapTransform 1048576 과 matcapNormalTexture 2097152, 램프 텍스처를 덜면 rampRows 와 rampRowControl 같은)
	// - 덜어 낸 변형을 짓는 동안(병렬 컴파일, setAsyncProgramBuild) 대신 그리는 모든 갈래를 켠 기본 몸과 점광을 넓힌 변형도 덜어 낸 갈래의 값을 꺼 올려 그 갈래가 보이지 않는다. (짓는 동안의 화면 = 다 지은 뒤의 화면)
	// - 부르면 품질 항목 toonFeatureMask 를 따르지 않고 이 값을 쓴다. (다시 따르게 하려면 setQualityFollowing)
	//==============================================================================
	/**
	 * @param { number } featureMask - 덜어 낼 기능 비트. (0 이면 덜지 않음)
	 * @example <caption>매트캡과 림을 덜어 낸 변형으로 그리기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setFeatureQualityMask(ToonRenderer.readFeatureQualityMask(["matcap", "rim"]));
	 * if (renderer.getFeatureQualityMask() !== ToonRenderer.readFeatureQualityMask(["matcap", "matcapTransform", "matcapNormalTexture", "rim", "rimLift"])) {
	 * 	throw new Error("unexpected feature mask " + renderer.getFeatureQualityMask());
	 * }
	 */
	setFeatureQualityMask(featureMask) {
		this.#isFeatureMaskQualityFollowing = false;
		this.applyFeatureQualityMask(featureMask);
	}

	//==============================================================================
	// 덜어 낼 기능 걸기. (따름을 건드리지 않는다, setFeatureQualityMask 와 품질 따름이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { number } featureMask - 덜어 낼 기능 비트.
	 * @private
	 */
	applyFeatureQualityMask(featureMask) {
		const masks = readQualityFeatureMasks(featureMask);
		const nextFeatureMask = masks.drawMask * TOON_LIGHT_FEATURE_KEY_SCALE + masks.lightMask;
		if (nextFeatureMask === this.#featureQualityMask) {
			return;
		}
		this.#featureQualityMask = nextFeatureMask;
		this.#qualityDrawFeatureMask = masks.drawMask;
		this.#qualityLightFeatureMask = masks.lightMask;
		this.markFrameChanged();
	}

	//==============================================================================
	// 덜어 낼 기능 반환. (덜지 않는 갈래와 모르는 비트를 버린 값)
	//==============================================================================
	/**
	 * @returns { number } 덜어 낼 기능 비트. (그리기 낱말 비트 x 4194304 + 빛 낱말 비트)
	 */
	getFeatureQualityMask() {
		return this.#featureQualityMask;
	}

	//==============================================================================
	// 기능 이름으로 덜어 낼 기능 비트 짓기. (그리기 낱말과 빛 낱말 이름 어느 쪽이든, 품질 항목 toonFeatureMask 의 값)
	//==============================================================================
	/**
	 * @static
	 * @param { Array<string> } featureNameList - 기능 이름. (그리기 낱말: baseTexture, emissiveTexture, decalTexture, matcap, angelRing, shadow, normalMap, boxProjection, maskTexture, shadeColorTexture, faceShadowTexture, hairHighlight, hairShiftTexture, shadeGrade, maximumBrightness, vertexShade, sunOverride, rampRowControl, matcapTransform, matcapNormalTexture, hatching, parallax, emissionAnimation, 빛 낱말: rampTexture, shadeStops, rim, shadeRim, intensityLimit, pointSpot, pointDecay, pointRange, pointLights, specular, rampRows, specularRamp, rimShade, backlight, environmentDiffuse, lightProbeDiffuse, lightmapDiffuse, lightmapDirection, ambientOcclusionColor)
	 * @returns { number } 덜어 낼 기능 비트. (모르는 이름이면 던진다)
	 * @example <caption>품질 설정에 툰 노멀 맵과 하이라이트 덜기 걸기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const featureMask = ToonRenderer.readFeatureQualityMask(["normalMap", "specular"]);
	 * if (featureMask !== 64 * 4194304 + 512) {
	 * 	throw new Error("unexpected feature mask " + featureMask);
	 * }
	 */
	static readFeatureQualityMask(featureNameList) {
		let drawMask = 0;
		let lightMask = 0;
		for (const name of featureNameList) {
			const drawBit = TOON_SHADER.readMaterialKeywordBit(name);
			const lightBit = TOON_SHADER.readSceneKeywordBit(name);
			if (drawBit === 0 && lightBit === 0) {
				throw new System.Error(`ToonRenderer.readFeatureQualityMask: 알 수 없는 기능 이름 ${name}`);
			}
			drawMask |= drawBit;
			lightMask |= lightBit;
		}
		return drawMask * TOON_LIGHT_FEATURE_KEY_SCALE + lightMask;
	}

	//==============================================================================
	// 품질 항목을 따를지 설정. (유니티 카메라와 빛의 'Use settings from Render Pipeline Asset' 꼴)
	// - 툰 렌더러가 따르는 항목은 shadowEnabled, shadowFilter, localShadowEnabled, shadowPenetration(그림자 꿰뚫음), toonFeatureMask, pointLightLimit(기본 빛 묶음, ToonLightSet.setQualityFollowing) 여섯이다. 다른 항목은 무시한다.
	// - true 면 다음 beginFrame 에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다. 엔진이 없으면 따르지 않고 지금 값을 쓴다.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목. (QualityItem.shadowEnabled, shadowFilter, localShadowEnabled, shadowPenetration, toonFeatureMask, pointLightLimit)
	 * @param { boolean } isFollowing - 따를지.
	 * @example <caption>거르기를 품질 단계에 다시 맡기기</caption>
	 * import { ToonRenderer, ShadowFilter, QualityItem } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setShadowFilter(ShadowFilter.hard);
	 * renderer.setQualityFollowing(QualityItem.shadowFilter, true);
	 * console.log(renderer.isQualityFollowing(QualityItem.shadowFilter));
	 */
	setQualityFollowing(item, isFollowing) {
		const isFollowingValue = isFollowing === true;
		switch (item) {
			case QualityItem.shadowEnabled: {
				this.#isShadowEnabledQualityFollowing = isFollowingValue;
				break;
			}
			case QualityItem.shadowFilter: {
				this.#isShadowFilterQualityFollowing = isFollowingValue;
				break;
			}
			case QualityItem.localShadowEnabled: {
				this.#isLocalShadowEnabledQualityFollowing = isFollowingValue;
				break;
			}
			case QualityItem.shadowPenetration: {
				this.#isShadowExtinctionQualityFollowing = isFollowingValue;
				break;
			}
			case QualityItem.toonFeatureMask: {
				this.#isFeatureMaskQualityFollowing = isFollowingValue;
				break;
			}
			case QualityItem.pointLightLimit: {
				this.#lightSet.setQualityFollowing(item, isFollowingValue);
				return;
			}
			default: {
				return;
			}
		}
		if (isFollowingValue) {
			this.#appliedQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item - 품질 항목.
	 * @returns { boolean } 따르면 true. (툰 렌더러가 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		switch (item) {
			case QualityItem.shadowEnabled: {
				return this.#isShadowEnabledQualityFollowing;
			}
			case QualityItem.shadowFilter: {
				return this.#isShadowFilterQualityFollowing;
			}
			case QualityItem.localShadowEnabled: {
				return this.#isLocalShadowEnabledQualityFollowing;
			}
			case QualityItem.shadowPenetration: {
				return this.#isShadowExtinctionQualityFollowing;
			}
			case QualityItem.toonFeatureMask: {
				return this.#isFeatureMaskQualityFollowing;
			}
			case QualityItem.pointLightLimit: {
				return this.#lightSet.isQualityFollowing(item);
			}
			default: {
				return false;
			}
		}
	}

	//==============================================================================
	// 품질 설정 따르기. (beginFrame 이 부른다, 엔진이 있고 바뀜 차례 번호가 달라졌을 때만 건다, 기본 빛 묶음의 점광 수 한도도 따르게 한다)
	//==============================================================================
	/**
	 * @private
	 */
	followQualitySettings() {
		this.#lightSet.followQualitySettings();
		if (!this.#isShadowEnabledQualityFollowing && !this.#isShadowFilterQualityFollowing && !this.#isLocalShadowEnabledQualityFollowing && !this.#isShadowExtinctionQualityFollowing && !this.#isFeatureMaskQualityFollowing) {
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
		if (this.#isShadowEnabledQualityFollowing) {
			this.applyShadowEnabled(qualitySettings.getValue(QualityItem.shadowEnabled) === true);
		}
		if (this.#isShadowFilterQualityFollowing) {
			this.applyShadowFilter(qualitySettings.getValue(QualityItem.shadowFilter));
		}
		if (this.#isLocalShadowEnabledQualityFollowing) {
			this.applyLocalShadowEnabled(qualitySettings.getValue(QualityItem.localShadowEnabled) === true);
		}
		if (this.#isShadowExtinctionQualityFollowing) {
			this.#isShadowExtinctionEnabled = qualitySettings.getValue(QualityItem.shadowPenetration) === true;
		}
		if (this.#isFeatureMaskQualityFollowing) {
			this.applyFeatureQualityMask(qualitySettings.getValue(QualityItem.toonFeatureMask));
		}
	}

	//==============================================================================
	// 받은 그림자 판의 값이 바뀌었으면 따라가기. (beginFrame 이 부른다, 기본 빛 묶음의 장면 빛이 받는 그림자를 바꿨으면 그것을 먼저 받는다)
	// - 판과 아틀라스의 받는 값 번호(getReceivedVersion)를 견준다. 바뀐 것이 없으면 아무것도 하지 않는다.
	//==============================================================================
	/**
	 * @private
	 */
	refreshShadowInputs() {
		const lightEnvironment = this.#lightSet.getLightEnvironment();
		if (lightEnvironment.getShadowVersion() !== this.#receivedShadowVersion) {
			this.#receivedShadowVersion = lightEnvironment.getShadowVersion();
			this.applyShadowInput(lightEnvironment.getShadowMap(), lightEnvironment.getShadowStrength());
			this.applyLocalShadowInput(lightEnvironment.getShadowAtlas(), lightEnvironment.getShadowAtlasStrength());
		}
		const shadowInput = this.#shadowInput;
		if (shadowInput !== null && shadowInput.receivedVersion !== shadowInput.shadowMap.getReceivedVersion()) {
			this.writeShadowInputValues(shadowInput);
			this.markFrameChanged();
		}
		const localShadowInput = this.#localShadowInput;
		if (localShadowInput !== null && localShadowInput.receivedVersion !== localShadowInput.shadowAtlas.getReceivedVersion()) {
			this.writeLocalShadowInputValues(localShadowInput);
			this.markFrameChanged();
		}
	}

	//==============================================================================
	// 이번 프레임에 읽을 해 그림자. (받을 그림자가 있고 받기가 켜졌을 때, 아니면 null)
	//==============================================================================
	/**
	 * @returns { object | null } setShadow 의 입력.
	 * @private
	 */
	readActiveShadowInput() {
		return this.#isShadowEnabled && this.#shadowInput !== null ? this.#shadowInput : this.#textureShadowInput;
	}

	//==============================================================================
	// 판이 없을 때 받을 해 그림자 쓰기. (깊이 텍스처와 행렬로 받은 그림자, 그림자를 받지 않으면 빈 것)
	// - 텍스처 전체가 칸 하나다. 행렬은 이 패스의 렌더 원점을 뺀 점을 받는 것 그대로다. 행렬의 수를 제자리에서 바꿔도 알아본다.
	// - 그림자를 받지 않는 그리기도 빈 것(1x1 깊이, 세기 0)을 받아 같은 프로그램으로 그린다. (그림자를 켜고 끌 때 프로그램을 새로 짓지 않는다)
	//==============================================================================
	/**
	 * @param { object | null } shadow - { depthTexture, lightElements, texelSize, lightAngularRadius }. (null 이면 빈 것)
	 * @param { number } strength - 그림자 세기.
	 * @private
	 */
	writeTextureShadowInput(shadow, strength) {
		let shadowInput = this.#textureShadowInput;
		if (shadowInput === null) {
			const elements = new System.Float32Array(16);
			shadowInput = { shadowMap: null, receivedVersion: 0, depthTexture: null, strength: 0, characterInput: null, isEmpty: true, texelSize: 0, ...createShadowRegionInput() };
			shadowInput.lightViewProjectionMatrix = { getElements: () => elements };
			shadowInput.depthBias = DEFAULT_SHADOW_DEPTH_BIAS;
			shadowInput.normalBias = DEFAULT_SHADOW_NORMAL_BIAS;
			this.#textureShadowInput = shadowInput;
		}
		const isEmpty = shadow === null;
		const depthTexture = isEmpty ? this.#emptyShadowTexture : shadow.depthTexture;
		const shadowStrength = isEmpty ? 0 : strength;
		const texelSize = isEmpty ? 1 : shadow.texelSize;
		const lightAngularRadius = isEmpty ? DEFAULT_SHADOW_LIGHT_ANGULAR_RADIUS : shadow.lightAngularRadius;
		const elements = shadowInput.lightViewProjectionMatrix.getElements();
		let isSame = shadowInput.depthTexture === depthTexture && shadowInput.strength === shadowStrength && shadowInput.texelSize === texelSize && shadowInput.lightAngularRadius === lightAngularRadius;
		for (let index = 0; isSame && !isEmpty && index < 16; ++index) {
			isSame = elements[index] === System.Math.fround(shadow.lightElements[index]);
		}
		if (isSame) {
			return;
		}
		if (!isEmpty) {
			elements.set(shadow.lightElements);
			shadowInput.depthRange = readShadowDepthRange(elements);
		}
		shadowInput.depthTexture = depthTexture;
		shadowInput.strength = shadowStrength;
		shadowInput.isEmpty = isEmpty;
		shadowInput.texelSize = texelSize;
		shadowInput.resolution = 1 / System.Math.max(0.000001, texelSize);
		shadowInput.lightAngularRadius = lightAngularRadius;
		shadowInput.biasRadius = 0;
		shadowInput.filterSettingsFilter = null;
		this.markFrameChanged();
	}

	//==============================================================================
	// 받은 판의 그림자 세기 바꾸기. (판을 다시 받지 않는다)
	//==============================================================================
	/**
	 * @param { number } strength - 그림자 세기.
	 * @private
	 */
	applyShadowStrength(strength) {
		if (this.#shadowInput !== null && this.#shadowInput.strength !== strength) {
			this.#shadowInput.strength = strength;
			this.markFrameChanged();
		}
	}

	//==============================================================================
	// 이번 프레임에 읽을 점광과 스포트라이트 그림자. (받을 아틀라스가 있고 받기가 켜졌을 때, 아니면 null)
	//==============================================================================
	/**
	 * @returns { object | null } setLocalShadows 의 입력.
	 * @private
	 */
	readActiveLocalShadowInput() {
		return this.#isLocalShadowEnabled ? this.#localShadowInput : null;
	}

	//==============================================================================
	// 그리기가 쓰는 해 그림자 거르기 비트를 빛 낱말에 걸기. (softShadow, shadowCompare)
	// - 해 그림자를 받지 않는 그리기와 받을 그림자가 없을 때는 두 비트를 모두 켠다. (그림자 글이 돌지 않으니 열쇠를 하나로 모은다)
	// - hard 는 softShadow 를 끄고, PCSS 는 shadowCompare 를 끈다. (PCSS 변형에서 softShadow 는 글을 바꾸지 않아 켠다)
	//==============================================================================
	/**
	 * @param { number } featureMask - 그리기 낱말.
	 * @param { number } lightFeatureMask - 빛 낱말. (readLightFeatureMask)
	 * @param { boolean } [isShadowReceived] - 해 그림자를 받는 프레임인지. (기본은 setShadow 로 받은 그림자가 있고 받기가 켜졌는지, 미리 짓기는 받기가 켜졌는지만 본다)
	 * @returns { number } 그림자 비트를 건 빛 낱말.
	 * @private
	 */
	readShadowFeatureMask(featureMask, lightFeatureMask, isShadowReceived = this.readActiveShadowInput() !== null) {
		const qualityLightFeatureMask = lightFeatureMask & ~this.#qualityLightFeatureMask; // 품질 항목 toonFeatureMask 가 덜어 낸 빛 갈래는 끈다.
		if (featureMask < 0 || (featureMask & TOON_DRAW_FEATURE_SHADOW) === 0 || !isShadowReceived) {
			return qualityLightFeatureMask | TOON_LIGHT_FEATURE_SHADOW_BITS;
		}
		return applyShadowFilterFeatureBits(qualityLightFeatureMask, this.#shadowFilter);
	}

	//==============================================================================
	// 해 그림자 유닛의 샘플러 객체 걸기. (PCSS 변형이면 비교를 끈 샘플러 객체, 아니면 풀어 텍스처의 비교 설정으로 읽게)
	//==============================================================================
	/**
	 * @param { boolean } isShadowDepthRead - 해 그림자를 날 깊이로 읽는 몸인지.
	 * @private
	 */
	bindShadowDepthSampler(isShadowDepthRead) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (!isShadowDepthRead) {
			webGL2RenderingContext.bindSampler(SHADOW_TEXTURE_UNIT, null);
			return;
		}
		if (this.#shadowDepthSampler === null) {
			this.#shadowDepthSampler = createShadowDepthSampler(webGL2RenderingContext);
		}
		webGL2RenderingContext.bindSampler(SHADOW_TEXTURE_UNIT, this.#shadowDepthSampler);
	}

	//==============================================================================
	// 모서리 어둠 텍스처 설정. (ToonPostProcess.drawAmbientOcclusion 의 결과나 null, 다음 beginFrame 부터)
	// - 텍스처를 건 동안 몸은 모서리 어둠 몸 프로그램(TOON_AMBIENT_OCCLUSION)으로 그리고, 화면 자리의 보임을 바탕빛(하늘과 땅 빛)에 곱한다.
	// - 직접 빛 몫(directLightingStrength, 0 ~ 1)이 0 보다 크면 해, 채움빛, 점광과 스포트라이트의 확산과 반사광에도 1 - 몫 x (1 - 보임) 을 곱한다. (유니티 URP SSAO 의 Direct Lighting Strength 꼴)
	//   칸(밝기 단계)을 고른 뒤에 곱해 칸 경계 자리는 옮겨 가지 않는다. 테두리빛, 빛남, 매트캡, 천사 고리는 그대로다. 몫 0 이면 바탕빛에만 곱한다.
	// - 비치는 것(alpha 나 틴트 알파가 1 보다 작음)과 텍스처의 깊이와 다른 면(선의 판에 없던 것)은 곱하지 않는다.
	// - null 이면 기본 몸 프로그램으로 돌아가 텍스처를 읽지 않는다. (끈 화면은 건 적이 없을 때와 같다)
	// - 머티리얼 텍스처와 그 그리기가 켠 내장 샘플러에 모서리 어둠 샘플러를 더해 TOON_MAXIMUM_SOLID_SAMPLERS(16)를 넘는 그리기는 기기와 상관없이 모서리 어둠 없이 그리고 한 번 알린다.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture - 선의 판 크기의 RGBA8. (r 보임, gba 깊이 24 비트, null 이면 끈다)
	 * @param { number } [directLightingStrength] - 직접 빛에 미치는 몫 0 ~ 1. (기본 0, 바탕빛에만 곱함)
	 * @example <caption>모서리 어둠을 걸고 그린 뒤 풀기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const texture = webGL2RenderingContext.createTexture();
	 * webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	 * webGL2RenderingContext.texStorage2D(webGL2RenderingContext.TEXTURE_2D, 1, webGL2RenderingContext.RGBA8, 300, 150);
	 * renderer.setAmbientOcclusionTexture(texture, 0.5);
	 * if (renderer.getAmbientOcclusionTexture() !== texture || renderer.getAmbientOcclusionDirectLightingStrength() !== 0.5) {
	 * 	throw new Error("ambient occlusion texture is not set");
	 * }
	 * renderer.setAmbientOcclusionTexture(null);
	 */
	setAmbientOcclusionTexture(texture, directLightingStrength = 0) {
		this.markFrameChanged();
		this.#lastProgramKey = null;
		this.#ambientOcclusionInput = texture !== null && texture !== undefined ? { texture: texture, origin: [0, 0], directLightingStrength: System.Math.max(0, System.Math.min(1, directLightingStrength)) } : null;
		if (this.#ambientOcclusionInput === null) {
			this.#ambientOcclusionColor = [0, 0, 0];
			this.#isAmbientOcclusionMultiBounce = false;
		}
	}

	//==============================================================================
	// 모서리 어둠의 색 설정. (PostProcessStack.setAmbientOcclusionColor, setAmbientOcclusionMultiBounce 의 값, 그리기 줄이 걸고 푼다)
	// - 바탕빛에 곱하는 보임 A 를 색 o 로 바꾼다. 고정 색이면 o = mix(색, 1, A), 다중 반사면 바탕색 ρ 로 o = max(A, G(A, ρ)) 다. (둘 다 주면 다중 반사)
	//   직접 빛 몫(setAmbientOcclusionTexture 의 둘째 인자)이 있으면 직접 빛에는 1 - 몫 x (1 - o) 를 곱한다. 트인 곳(A 가 1)은 그대로다.
	// - 모서리 어둠을 읽는 몸(툰 몸과 LitMaterial)에 모두 걸린다. LitMaterial 의 간접 반사광에는 지금처럼 보임 A 를 곱한다.
	// - 검정에 다중 반사 끔(처음 값)이면 프로그램과 화면이 그대로다. 아니면 그 셈을 넣은 몸 변형으로 그린다. (빛 기능 비트 ambientOcclusionColor)
	// - setAmbientOcclusionTexture(null) 이면 처음 값으로 돌아간다.
	//==============================================================================
	/**
	 * @param { Array<number> } color - [r, g, b] 다 가린 곳의 색. (선형, 0 ~ 1)
	 * @param { boolean } [isMultiBounce] - 바탕색으로 물드는 다중 반사로 셈할지. (기본 false)
	 * @example <caption>가린 곳을 푸른 보랏빛으로</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const texture = webGL2RenderingContext.createTexture();
	 * webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	 * webGL2RenderingContext.texStorage2D(webGL2RenderingContext.TEXTURE_2D, 1, webGL2RenderingContext.RGBA8, 300, 150);
	 * renderer.setAmbientOcclusionTexture(texture);
	 * renderer.setAmbientOcclusionColor([0.2, 0.15, 0.35]);
	 * if (renderer.getAmbientOcclusionColor()[2] !== 0.35 || renderer.isAmbientOcclusionMultiBounce()) {
	 * 	throw new Error("ambient occlusion color is not set");
	 * }
	 * renderer.setAmbientOcclusionTexture(null);
	 */
	setAmbientOcclusionColor(color, isMultiBounce = false) {
		this.#ambientOcclusionColor = readAmbientOcclusionColorValue(color);
		this.#isAmbientOcclusionMultiBounce = isMultiBounce === true;
	}

	//==============================================================================
	// 모서리 어둠의 색 반환. (걸지 않았으면 검정)
	//==============================================================================
	/**
	 * @returns { Array<number> } [r, g, b] 선형 색. (새 배열)
	 */
	getAmbientOcclusionColor() {
		return this.#ambientOcclusionColor.slice();
	}

	//==============================================================================
	// 모서리 어둠이 바탕색으로 물드는지 반환. (다중 반사)
	//==============================================================================
	/**
	 * @returns { boolean } setAmbientOcclusionColor 의 둘째 인자.
	 */
	isAmbientOcclusionMultiBounce() {
		return this.#isAmbientOcclusionMultiBounce;
	}

	//==============================================================================
	// 이 프레임의 몸이 모서리 어둠의 색을 받는지. (텍스처를 걸었고 색이 검정이 아니거나 다중 반사일 때)
	//==============================================================================
	/**
	 * @returns { boolean } 받으면 true.
	 * @private
	 */
	isAmbientOcclusionColored() {
		return this.#ambientOcclusionInput !== null && isAmbientOcclusionColorUsed(this.#ambientOcclusionColor, this.#isAmbientOcclusionMultiBounce);
	}

	//==============================================================================
	// 모서리 어둠의 색 올리기. (그 갈래를 넣은 몸만, 같은 값이면 건너뛴다)
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 지금 쓰는 몸 프로그램.
	 * @private
	 */
	uploadAmbientOcclusionColor(shaderProgram) {
		const color = this.#ambientOcclusionColor;
		this.writeUniformFloats(shaderProgram, "ambientOcclusionColor", 4, color[0], color[1], color[2], this.#isAmbientOcclusionMultiBounce ? 1 : 0);
	}

	//==============================================================================
	// 셰이더를 든 재질의 몸을 그릴 패스 설정. (그리기 줄이 표면 아래 흐림의 판에 그리기 앞에 subsurface 로, 뒤에 forward 로)
	// - 그 패스를 내는 셰이더의 그리기에만 바꾼다. 툰 몸은 이 값을 읽지 않는다.
	//==============================================================================
	/**
	 * @param { string } pass - ShaderPass.forward 나 subsurface.
	 * @private
	 */
	setMeshBodyPass(pass) {
		this.#meshBodyPass = pass;
	}

	//==============================================================================
	// 셰이더를 든 재질의 몸이 화면 공간 반사가 바꿀 몫을 적을지 설정. (그리기 줄이 부른다, 불투명한 그리기에만 켠다)
	// - 켜면 이 화소의 밝기 가운데 간접 반사의 몫을 1 에서 뺀 값을 색 대신 알파에 적는다. 화면 공간 반사가 그 몫을 비친 색으로 바꾸고 알파를 1 로 돌린다.
	// - 그 키워드(reflectionShare)를 갖춘 셰이더만 적는다. 처음은 꺼짐이고, 끄면 프로그램과 화면이 그대로다.
	//==============================================================================
	/**
	 * @param { boolean } isWritten - 적으면 true.
	 * @private
	 */
	setReflectionShareWritten(isWritten) {
		this.#isReflectionShareWritten = isWritten;
	}

	//==============================================================================
	// 모서리 어둠이 직접 빛에 미치는 몫 반환. (setAmbientOcclusionTexture 의 둘째 인자, 걸지 않았으면 0)
	//==============================================================================
	/**
	 * @returns { number } 0 ~ 1.
	 */
	getAmbientOcclusionDirectLightingStrength() {
		return this.#ambientOcclusionInput !== null ? this.#ambientOcclusionInput.directLightingStrength : 0;
	}

	//==============================================================================
	// 모서리 어둠 텍스처 반환. (걸지 않았으면 null)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } setAmbientOcclusionTexture 로 건 텍스처.
	 */
	getAmbientOcclusionTexture() {
		return this.#ambientOcclusionInput !== null ? this.#ambientOcclusionInput.texture : null;
	}

	//==============================================================================
	// 몸 프로그램 반환. (머티리얼을 주면 그 머티리얼의 것, 짓지 못했으면 null)
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } [material] - 머티리얼. (기본 null 이면 기본 프로그램)
	 * @returns { ShaderProgram | null } 몸 프로그램. (짓지 못했거나, 머티리얼 텍스처와 모든 갈래의 내장 샘플러를 더해 TOON_MAXIMUM_SOLID_SAMPLERS 를 넘어 모든 갈래를 켠 몸을 짓지 않았으면 null)
	 */
	getSolidProgram(material = null) {
		const programSet = this.readProgramSet(material, null);
		return programSet !== null && programSet.solid !== null ? programSet.solid.program : null;
	}

	//==============================================================================
	// 바깥선 프로그램 반환.
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } [material] - 머티리얼. (기본 null 이면 기본 프로그램)
	 * @returns { ShaderProgram | null } 바깥선 프로그램. (짓지 못했으면 null)
	 */
	getOutlineProgram(material = null) {
		const programSet = this.readProgramSet(material, null);
		return programSet !== null ? programSet.outline.program : null;
	}

	//==============================================================================
	// 그림자 깊이 프로그램 반환.
	//==============================================================================
	/**
	 * @param { ToonMaterial | null } [material] - 머티리얼. (기본 null 이면 기본 프로그램)
	 * @returns { ShaderProgram | null } 그림자 깊이 프로그램. (짓지 못했으면 null)
	 */
	getDepthProgram(material = null) {
		const programSet = this.readProgramSet(material, null);
		return programSet !== null ? programSet.depth.program : null;
	}
}


//==============================================================================
// 프로그램 변형 미리 짓기의 진행. (ToonRenderer.prewarmDrawQueue 의 결과)
// - 컴파일이 끝난 것을 프레임마다 나눠 끝낸다. (requestAnimationFrame, 병렬 컴파일 확장이 없으면 만들 때 이미 끝나 있다)
//==============================================================================
/**
 * @example <caption>불러오는 동안 미리 짓고 끝나면 시작하기</caption>
 * import { ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createSphereGeometry(0.5, 16, 10), Matrix4.createIdentity(), "#c0d0ff");
 * const mesh = renderer.createMesh(builder.readArrays());
 * const queue = new ToonDrawQueue();
 * queue.addMesh(mesh, Matrix4.createIdentity(), { castsShadow: false });
 * const prewarm = renderer.prewarmDrawQueue(queue);
 * await prewarm.wait();
 * console.log(prewarm.isReady());
 */
export class ToonProgramPrewarm extends ShaderProgramPrewarm {
	//==============================================================================
	// 생성. (ToonRenderer.prewarmDrawQueue 가 부른다, 걸음은 렌더러의 advancePrewarm)
	//==============================================================================
	/**
	 * @constructor
	 * @param { ToonRenderer } renderer - 렌더러.
	 * @param { Array<object> } unitList - 맡긴 칸.
	 * @private
	 */
	constructor(renderer, unitList) {
		super((pendingUnitList) => renderer.advancePrewarm(pendingUnitList), unitList);
	}
}
