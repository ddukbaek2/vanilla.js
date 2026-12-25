//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { addColorSpaceDefine, readEngineColorSpace } from "../core/graphic/colorspace.js";
import { ENVIRONMENT_REFLECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_SAMPLER_NAME, readEnvironmentIndirectGlsl, REFLECTION_PROBE_SAMPLER_NAME, replaceShaderAnchor } from "./environmentlight.js";
import { insertLegacyLitLighting, LEGACY_LIT_CHARACTER_SHADOW_BODY_ANCHOR, LEGACY_LIT_CHARACTER_SHADOW_BODY_GLSL, LEGACY_LIT_COLOR_CHUNK, LEGACY_LIT_FRAGMENT_INPUT_CHUNK, LEGACY_LIT_PLAIN_DEPTH_VERTEX_CHUNK, LEGACY_LIT_PLAIN_VIEW_DIRECTION_CHUNK, LEGACY_LIT_SHADOW_CHUNK, LEGACY_LIT_SHADOW_REGION_CHUNK, LEGACY_LIT_SURFACE_CHUNK, LEGACY_LIT_TEXTURE_CHUNK, LEGACY_LIT_VERTEX_BODY, readLegacyLitPlainMain, readLegacyLitPlainVertex } from "./legacylitshader.js";
import { ADDITIONAL_LIGHTING_GLSL, LIT_MODEL_GLSL, SURFACE_LIGHT_GLSL, TANGENT_NORMAL_GLSL } from "./litshader.js";
import { ATTRIBUTE_LOCATIONS_3D } from "./renderer3d.js";
import { IndirectMode, Shader, ShaderLibrary, ShaderPass } from "./shader.js";
import { SHADOW_PCSS_GLSL } from "./shadowmap.js";
import { CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, CHARACTER_SHADOW_VERTEX_BODY_GLSL, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL, SHADOW_REGION_GLSL } from "./shadowregion.js";
import { DISSOLVE_FRAGMENT_GLSL, DISSOLVE_SAMPLER_GLSL } from "./toon/toondissolve.js";
import { AMBIENT_OCCLUSION_CHUNK, AMBIENT_OCCLUSION_COLOR_GLSL, COLOR_SPACE_CHUNK, DEFAULT_VERTEX_CHUNK, DEPTH_FRAGMENT_SHADER, DEPTH_VERTEX_BODY, FRAME_BLOCK_CHUNK, insertLodFadeDither, MORPH_VERTEX_STRUCT_CHUNK, SOLID_VERTEX_BODY, SUN_SHADOW_CHUNK, TOON_DISSOLVE_VERTEX_GLSL, TOON_MORPH_GLSL, VERTEX_COMMON_CHUNK, VERTEX_HEAD_CHUNK, VERTEX_STRUCT_CHUNK, VIEW_DIRECTION_CHUNK } from "./toon/toonrenderer.js";


//==============================================================================
// 메시 꼴 셰이딩 모형의 셰이더. (LitMaterial 의 "vanilla/litMesh", UnlitMaterial 의 "vanilla/unlit", LegacyLitMaterial 의 "vanilla/legacyLit")
// - 정점 셰이더는 툰 몸과 같은 글이다. (꼭짓점 꼴, 인스턴싱, 뼈대, 모프, 재질 정점 조각, 해 그림자 자리) 그래서 같은 모형을 어느 재질로 그려도 자리와 깊이가 같다.
// - 조각 셰이더는 공통 머리(프레임 블록, 재질 블록 MeshDrawMaterial, 색 공간, 표면 읽기, 안개)에 모형의 셈을 잇는다. Lit 은 litshader.js 의 PBR 셈과 추가 빛, 툰과 같은 그림자 받기를 쓴다.
// - 갈래는 켠 키워드의 정의만 넣는다. (쓰지 않는 텍스처와 빛은 프로그램에 없다, 유니티 shader_feature 와 multi_compile 꼴)
//   장면 키워드: shadow(해 그림자), softShadow 와 shadowCompare(거르기, 툰과 같은 뜻), pointLights, localShadow(점광 그림자, pointLights 와 같이), fillLight, fog, environmentReflection(환경 반사),
//   reflectionProbe(반사 프로브), reflectionProbeBlending(둘 섞기와 구역 끝에서 옅어지기), reflectionProbeBoxProjection(상자 투영, 둘 다 reflectionProbe 와 같이),
//   lightmap(라이트맵), lightmapDirection(방향 라이트맵), lightmapBicubic(쌍삼차 읽기, 둘 다 lightmap 과 같이),
//   characterShadow(캐릭터 칸이 있는 해 그림자 판 받기)와 shadowExtinction(그림자 꿰뚫음, 둘 다 shadow 와 같이, 툰 몸과 같은 글 shadowregion.js),
//   ambientOcclusionColor(모서리 어둠의 색, 모서리 어둠을 받는 몸에만, 툰 몸과 같은 글 AMBIENT_OCCLUSION_COLOR_GLSL),
//   reflectionShare(화면 공간 반사가 바꿀 몫, 이 화소의 밝기 가운데 간접 반사의 몫을 1 에서 뺀 값을 알파에 적는다, 불투명한 몸에만).
// - 간접광은 Indirect 하나로 받는다. Lit 은 반구(IndirectMode.hemisphere), 환경의 구면 조화 함수(sphericalHarmonics), 물체 자리의 라이트 프로브(lightProbe), 두 번째 UV 의 라이트맵(lightmap, directionalLightmap)을 갖췄고, 다른 길은 readIndirect 의 글만 늘린다.
//   환경 바탕빛과 반사는 그 길을 고르거나 키워드를 켠 요청에서만 readIndirect 를 바꿔 넣는다. (environmentlight.js, 켜지 않은 몸의 글은 그대로다, 장면 낱말 -1 은 반사와 프로브를 켜지 않는다)
// - 재질의 셰이더 조각: uniformChunk 는 유니폼과 함수, vertexChunk 는 void applyVertex(inout ToonVertex vertex)(툰과 같다),
//   surfaceChunk 는 void applySurface(inout Surface surface)(틴트와 빛 전, baseColor 는 선형), lightChunk 는 void applyLight(Surface surface, inout Lighting lighting)(Lit 만, 빛을 모은 뒤 합치기 전)를 정의한다.
//   Surface { vec3 baseColor, float alpha, vec3 emission, vec3 normal, vec3 geometryNormal, vec3 localPosition, vec3 worldPosition, vec3 viewDirection, vec2 uv, vec2 uv1, float metallic, float roughness, float occlusion, vec3 specularTint }
//   Lighting { vec3 direct (해와 추가 빛, 바탕색까지 곱한 것), vec3 indirect (간접광), float shadow (해 그림자 0 ~ 1) }
// - 옛 겉모습 Lit(LegacyLitMaterial)은 Lit 과 같은 틀에서 정점 몸통, 표면 읽기, 해 그림자 받기, 색 공간, 바탕빛 줄이기만 legacylitshader.js 의 조각으로 바꾼다. 장면 키워드는 Lit 과 같고 재질 키워드는 디졸브뿐이다. (텍스처 여덟은 늘 읽는다)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 재질 키워드 → 정의 이름. (차례가 소스의 정의 차례)
const LIT_MATERIAL_KEYWORD_LIST = ["baseTexture", "metallicRoughnessTexture", "normalMap", "occlusionTexture", "emissiveTexture", "glossinessTexture", "specularTexture", "opacityTexture", "alphaTest", "encodedColorTexture", "vertexColor", "opaqueAlpha", "dissolve"];
const UNLIT_MATERIAL_KEYWORD_LIST = ["baseTexture", "alphaTest", "vertexColor", "dissolve"];
const EXPLICIT_MATERIAL_KEYWORD_LIST = ["encodedColorTexture", "vertexColor", "opaqueAlpha", "dissolve"]; // 재질 낱말에 그 비트를 적었을 때만 켜는 키워드. (모두 켬을 뜻하는 -1 은 켜지 않는다)
const LIT_SCENE_KEYWORD_LIST = ["shadow", "softShadow", "shadowCompare", "pointLights", "localShadow", "fillLight", "fog", "environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic", "characterShadow", "shadowExtinction", "ambientOcclusionColor", "reflectionShare"];
const LIT_EXPLICIT_KEYWORD_LIST = ["environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic", "characterShadow", "shadowExtinction", "ambientOcclusionColor", "reflectionShare"]; // 장면 낱말에 그 비트를 적었을 때만 켜는 키워드. (-1 은 켜지 않는다)
const UNLIT_SCENE_KEYWORD_LIST = ["fog"];
const KEYWORD_DEFINE_TABLE = {
	baseTexture: "MESH_BASE_TEXTURE",
	metallicRoughnessTexture: "MESH_METALLIC_ROUGHNESS_TEXTURE",
	normalMap: "MESH_NORMAL_MAP",
	occlusionTexture: "MESH_OCCLUSION_TEXTURE",
	emissiveTexture: "MESH_EMISSIVE_TEXTURE",
	glossinessTexture: "MESH_GLOSSINESS_TEXTURE",
	specularTexture: "MESH_SPECULAR_TEXTURE",
	opacityTexture: "MESH_OPACITY_TEXTURE",
	alphaTest: "MESH_ALPHA_TEST",
	encodedColorTexture: "MESH_ENCODED_COLOR_TEXTURE",
	vertexColor: "MESH_VERTEX_COLOR",
	opaqueAlpha: "MESH_OPAQUE_ALPHA",
	dissolve: "MESH_DISSOLVE",
	shadow: "MESH_SHADOW",
	softShadow: "MESH_SOFT_SHADOW",
	shadowCompare: "MESH_SHADOW_COMPARE",
	pointLights: "LIT_POINT_LIGHTS",
	localShadow: "LIT_LOCAL_SHADOW",
	fillLight: "LIT_FILL_LIGHT",
	fog: "MESH_FOG",
	environmentReflection: "MESH_ENVIRONMENT_REFLECTION",
	reflectionProbe: "MESH_REFLECTION_PROBE",
	reflectionProbeBlending: "MESH_REFLECTION_PROBE_BLENDING",
	reflectionProbeBoxProjection: "REFLECTION_PROBE_BOX_PROJECTION",
	lightmap: "MESH_LIGHTMAP",
	lightmapDirection: "MESH_LIGHTMAP_DIRECTION",
	lightmapBicubic: "MESH_LIGHTMAP_BICUBIC",
	characterShadow: "TOON_CHARACTER_SHADOW",
	shadowExtinction: "TOON_SHADOW_EXTINCTION",
	ambientOcclusionColor: "TOON_AMBIENT_OCCLUSION_COLOR",
	reflectionShare: "MESH_REFLECTION_SHARE",
	plainDraw: "MESH_PLAIN_DRAW",
};

// 키워드가 켜면 쓰는 내장 샘플러. (모서리 어둠은 요청의 isAmbientOcclusion 이 켠다)
const LIT_SAMPLER_LIST = [
	{ name: "baseColorTexture", keyword: "baseTexture", requires: null },
	{ name: "metallicRoughnessTexture", keyword: "metallicRoughnessTexture", requires: null },
	{ name: "normalMapTexture", keyword: "normalMap", requires: null },
	{ name: "occlusionTexture", keyword: "occlusionTexture", requires: null },
	{ name: "emissiveTexture", keyword: "emissiveTexture", requires: null },
	{ name: "glossinessTexture", keyword: "glossinessTexture", requires: null },
	{ name: "specularTexture", keyword: "specularTexture", requires: null },
	{ name: "opacityTexture", keyword: "opacityTexture", requires: null },
	{ name: "shadowTexture", keyword: "shadow", requires: null },
	{ name: "localShadowTexture", keyword: "localShadow", requires: "pointLights" },
	{ name: ENVIRONMENT_REFLECTION_SAMPLER_NAME, keyword: "environmentReflection", requires: null },
	{ name: REFLECTION_PROBE_SAMPLER_NAME, keyword: "reflectionProbe", requires: null },
	{ name: LIGHTMAP_SAMPLER_NAME, keyword: "lightmap", requires: null },
	{ name: LIGHTMAP_DIRECTION_SAMPLER_NAME, keyword: "lightmapDirection", requires: "lightmap" },
	{ name: "controlTexture", keyword: "dissolve", requires: null }, // 디졸브 마스크. (컨트롤 텍스처 A, 모드는 유니폼이라 마스크가 아니어도 선언된다)
];
const UNLIT_SAMPLER_LIST = [
	{ name: "baseColorTexture", keyword: "baseTexture", requires: null },
	{ name: "controlTexture", keyword: "dissolve", requires: null }, // 디졸브 마스크. (컨트롤 텍스처 A, 모드는 유니폼이라 마스크가 아니어도 선언된다)
];

// 옛 겉모습 Lit 의 재질 키워드와 내장 샘플러. (재질 텍스처 여덟은 늘 쓴다, 장면 샘플러는 Lit 과 같다)
const LEGACY_LIT_MATERIAL_KEYWORD_LIST = ["dissolve"];
const LEGACY_LIT_SCENE_KEYWORD_LIST = [...LIT_SCENE_KEYWORD_LIST, "plainDraw"]; // plainDraw 는 꼴 없는 그리기. (그 비트를 적었을 때만 켠다)
const LEGACY_LIT_SAMPLER_LIST = LIT_SAMPLER_LIST.map((sampler) => {
	const isMaterialTexture = LIT_MATERIAL_KEYWORD_LIST.includes(sampler.keyword) && sampler.keyword !== "dissolve";
	return isMaterialTexture ? { name: sampler.name, keyword: null, requires: null } : sampler;
});

// 재질 블록. (바인딩 MATERIAL_BLOCK_BINDING, 툰 재질 블록과 같은 버퍼 꼴이라 그리기 꼴이 정하는 칸(틴트, 빛남, UV 옮김, 틴트 섞기, 알파, 색 배, 소프트 엣지, 알파 시험, 미리 곱한 출력)은 같은 자리다)
// - baseColorFactor.w 는 노멀 맵의 xy 배, emissiveFactor.w 는 두 채널 노멀 맵인지, surfaceFactors 는 금속, 거칠기, 바탕색 텍스처를 풀지, 빛남 텍스처를 풀지다.
const MATERIAL_BLOCK_CHUNK = `layout(std140) uniform MeshDrawMaterial {
	vec4 tintColor;
	vec4 emissiveColor;
	vec4 uvTransform;
	vec4 baseColorFactor;
	vec4 emissiveFactor;
	vec4 surfaceFactors;
	vec3 reservedFactors;
	float tintAmount;
	vec3 reservedSettings;
	float alpha;
	vec4 reservedColor;
	vec2 reservedScale;
	float colorScale;
	float softEdge;
	float alphaCutoff;
	float premultipliedOutput;
	float reservedShadow;
	float reservedOffset;
};
`;

// 재질 텍스처의 선언. (켠 키워드의 것만)
const MATERIAL_TEXTURE_CHUNK = `#ifdef MESH_BASE_TEXTURE
uniform sampler2D baseColorTexture;
#endif
#ifdef MESH_METALLIC_ROUGHNESS_TEXTURE
uniform sampler2D metallicRoughnessTexture;
#endif
#ifdef MESH_NORMAL_MAP
uniform sampler2D normalMapTexture;
#endif
#ifdef MESH_OCCLUSION_TEXTURE
uniform sampler2D occlusionTexture;
#endif
#ifdef MESH_EMISSIVE_TEXTURE
uniform sampler2D emissiveTexture;
#endif
#ifdef MESH_GLOSSINESS_TEXTURE
uniform sampler2D glossinessTexture;
#endif
#ifdef MESH_SPECULAR_TEXTURE
uniform sampler2D specularTexture;
#endif
#ifdef MESH_OPACITY_TEXTURE
uniform sampler2D opacityTexture;
#endif
`;

// 몸 조각 셰이더의 유니폼과 넘겨받는 값. (프레임 블록 뒤에 둔다)
const FRAGMENT_INPUT_CHUNK = `in vec3 worldPosition;
in vec3 localPosition;
in vec3 worldNormal;
in vec3 surfaceColor;
in vec2 surfaceUv;
in vec2 surfaceUv1;
in vec4 surfaceTint;
in vec4 surfaceEmissive;
in vec4 lightSpacePosition;
#ifdef MESH_FOG
uniform vec3 fogColor;
uniform vec2 fogRange;
#endif
out vec4 fragmentColor;
const float RECIPROCAL_PI = 0.3183098862;
`;

// 표면 읽기. (꼭짓점 색 x 인스턴스 틴트 x 재질 바탕색 x 텍스처, 모두 선형, 빛남은 재질과 그리기와 인스턴스 것을 더한다)
// - 색 텍스처는 선형 색 공간이면 GPU 가 풀어 준 값이고, 감마 색 공간이면 여기서 푼다. (재질이 이미 풀린 텍스처를 쥐었으면 그대로)
// - 뒷면(gl_FrontFacing 이 거짓)은 노멀을 뒤집는다. (면 버리기를 끈 재질의 뒷면도 제 빛을 받는다)
const SURFACE_CHUNK = `vec3 readColorTexel(vec3 color, float isEncoded) {
#ifdef VANILLA_COLOR_SPACE_LINEAR
	return color;
#else
	return isEncoded > 0.5 ? toLinear(color) : color;
#endif
}
Surface readSurface() {
	Surface surface;
	vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
	surface.baseColor = toLinear(surfaceColor) * toLinear(surfaceTint.rgb) * baseColorFactor.rgb;
	surface.alpha = alpha * tintColor.a * surfaceTint.a;
#ifdef MESH_BASE_TEXTURE
	vec4 baseColorTexel = texture(baseColorTexture, uv);
	surface.baseColor *= readColorTexel(baseColorTexel.rgb, surfaceFactors.z);
	surface.alpha *= baseColorTexel.a;
#endif
#ifdef MESH_OPACITY_TEXTURE
	surface.alpha *= texture(opacityTexture, uv).r;
#endif
	surface.emission = emissiveFactor.rgb;
#ifdef MESH_EMISSIVE_TEXTURE
	surface.emission *= readColorTexel(texture(emissiveTexture, uv).rgb, surfaceFactors.w);
#endif
	surface.emission += toLinear(emissiveColor.rgb) * emissiveColor.a + toLinear(surfaceEmissive.rgb) * surfaceEmissive.a;
	surface.localPosition = localPosition;
	surface.worldPosition = worldPosition;
	surface.viewDirection = readViewDirection();
	surface.uv = surfaceUv;
	surface.uv1 = surfaceUv1;
	surface.geometryNormal = normalize(gl_FrontFacing ? worldNormal : -worldNormal);
	surface.normal = surface.geometryNormal;
	surface.metallic = surfaceFactors.x;
	surface.roughness = surfaceFactors.y;
	surface.occlusion = 1.0;
	surface.specularTint = vec3(1.0);
#ifdef MESH_GLOSSINESS_TEXTURE
	surface.roughness *= 1.0 - texture(glossinessTexture, uv).r;
#endif
#ifdef MESH_METALLIC_ROUGHNESS_TEXTURE
	vec4 metallicRoughnessTexel = texture(metallicRoughnessTexture, uv);
	surface.roughness *= metallicRoughnessTexel.g;
	surface.metallic *= metallicRoughnessTexel.b;
#endif
	surface.roughness = clamp(surface.roughness, 0.045, 1.0);
#ifdef MESH_OCCLUSION_TEXTURE
	surface.occlusion = texture(occlusionTexture, uv).r;
#endif
#ifdef MESH_SPECULAR_TEXTURE
	surface.specularTint = texture(specularTexture, uv).rgb;
#endif
#ifdef MESH_NORMAL_MAP
	vec3 tangentNormal = texture(normalMapTexture, uv).xyz * 2.0 - 1.0;
	// 두 채널(BC5) 노멀 맵이면 xy 에서 z 를 되살린다.
	if (emissiveFactor.w > 0.5) {
		tangentNormal.z = sqrt(max(0.0, 1.0 - dot(tangentNormal.xy, tangentNormal.xy)));
	}
	surface.normal = applyTangentNormal(surface.geometryNormal, vec3(tangentNormal.xy * baseColorFactor.w, tangentNormal.z), worldPosition, uv);
#endif
	return surface;
}
`;

// 선형 색 공간에서 값 그대로 올린 sRGB 색 텍스처를 푸는 글. (재질 키워드 encodedColorTexture, 재질의 텍스처 풀기 값이 2 인 것만, 1 은 GPU 가 푼 것이라 그대로)
const ENCODED_COLOR_TEXEL_ANCHOR = `#ifdef VANILLA_COLOR_SPACE_LINEAR
	return color;
`;
const ENCODED_COLOR_TEXEL_GLSL = `#ifdef VANILLA_COLOR_SPACE_LINEAR
	return isEncoded > 1.5 ? toLinear(color) : color;
`;

// 모형 파일의 꼭짓점 색(glTF COLOR_0)을 받는 글. (재질 키워드 vertexColor, 그 색을 가진 모형만 렌더러가 켠다)
// - 꼭짓점 색 칸은 sRGB 로 담은 값이라 정점 셰이더가 선형으로 풀어 넘긴다. 그래서 꼭짓점 사이가 선형으로 이어진다. (명세의 꼭짓점 색은 바탕색에 곱하는 선형 값)
// - 넷째 칸은 알파다. 인스턴스 틴트의 알파에 곱해 불투명도에 든다. opaqueAlpha 를 같이 켜면 곱하지 않는다.
const VERTEX_COLOR_HEAD_ANCHOR = "in vec3 vertexColor;\n";
const VERTEX_COLOR_HEAD_GLSL = "in vec4 vertexColor;\n";
const VERTEX_COLOR_READ_ANCHOR = "	vertex.color = vertexColor;\n";
const VERTEX_COLOR_READ_GLSL = "	vertex.color = vertexColor.rgb;\n";
const VERTEX_COLOR_ALPHA_ANCHOR = "	vertex.tint = readInstanceTint();\n";
const VERTEX_COLOR_ALPHA_GLSL = "	vertex.tint = readInstanceTint();\n	vertex.tint.a *= vertexColor.a;\n";
const VERTEX_COLOR_OUTPUT_ANCHOR = "	surfaceColor = vertex.color;\n";
const VERTEX_COLOR_OUTPUT_GLSL = "	surfaceColor = toLinear(vertex.color);\n";
const VERTEX_COLOR_SURFACE_ANCHOR = "surface.baseColor = toLinear(surfaceColor) * ";
const VERTEX_COLOR_SURFACE_GLSL = "surface.baseColor = surfaceColor * ";

// 바탕색 텍스처의 알파를 읽지 않는 글. (재질 키워드 opaqueAlpha, 모형 파일이 불투명으로 정한 재질)
const OPAQUE_ALPHA_ANCHOR = "	surface.alpha *= baseColorTexel.a;\n";

// 디졸브를 받는 글. (재질 키워드 dissolve, 툰 몸과 같은 조각 toondissolve.js, 그리기 꼴이 디졸브를 켠 그리기만 렌더러가 켠다)
// - 차례는 툰 몸과 같다. 알파 시험은 디졸브를 곱하기 앞의 불투명도로 보고, 경계 색은 틴트 뒤에 바탕색에 섞고 빛남에 더한다.
const DISSOLVE_SURFACE_ANCHOR = "	surface.baseColor = tintAmount < 0.0 ? surface.baseColor * tintLinear : mix(surface.baseColor, tintLinear, tintAmount);\n";
const DISSOLVE_SURFACE_GLSL = `	float dissolveValue = readDissolveValue();
	surface.alpha *= applyDissolve(dissolveValue);
	float dissolveEdge = readDissolveEdge(dissolveValue);
	vec3 dissolveEdgeColor = toLinear(dissolveColor.rgb);
	surface.baseColor = mix(surface.baseColor, dissolveEdgeColor, dissolveEdge);
	surface.emission += dissolveEdgeColor * (dissolveColor.a * dissolveEdge);
`;
const DISSOLVE_DEPTH_ANCHOR = "void main() {\n";
const DISSOLVE_DEPTH_GLSL = DISSOLVE_SAMPLER_GLSL + DISSOLVE_FRAGMENT_GLSL + "void main() {\n	applyDissolve(readDissolveValue());\n";

// Lit 의 빛. (장면 빛의 단위는 툰과 같다: 빛 꼴이 ÷π(energyNormalized)가 아니면 색에 π 를 곱해 확산이 바탕색 x 색 x N.L 이 되게 한다)
// - 해 그림자와 모서리 어둠은 툰 몸과 같은 글과 같은 뜻이다. 모서리 어둠은 간접광에, 그 직접 빛 몫은 직접 빛에 곱한다.
const LIT_UNIFORM_CHUNK = `uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform float energyNormalized;
#ifdef TOON_AMBIENT_OCCLUSION
uniform sampler2D ambientOcclusionTexture;
#endif
#ifdef MESH_SHADOW
#ifdef MESH_SHADOW_COMPARE
uniform sampler2DShadow shadowTexture;
#else
#define TOON_NO_SHADOW_COMPARE
uniform highp sampler2D shadowTexture;
${SHADOW_PCSS_GLSL}#endif
#ifdef MESH_SOFT_SHADOW
#define TOON_USES_SOFT_SHADOW true
#else
#define TOON_USES_SOFT_SHADOW false
#endif
#endif
`;
const LIT_LIGHTING_CHUNK = `Indirect readIndirect(Surface surface, float visibility) {
	Indirect indirect;
	indirect.diffuse = mix(groundColor, skyColor, surface.normal.y * 0.5 + 0.5);
	indirect.specular = vec3(0.0);
	indirect.visibility = visibility;
	return indirect;
}
Lighting readLighting(Surface surface) {
	Lighting lighting;
	bool isEnergyNormalized = energyNormalized > 0.5;
	float lightColorScale = isEnergyNormalized ? 1.0 : LIT_PI;
	float ambientOcclusion = readAmbientOcclusion();
	float directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - ambientOcclusion);
	Light sun;
	sun.direction = -normalize(sunDirection);
	sun.color = sunColor * lightColorScale;
	sun.shadow = 1.0;
#ifdef MESH_SHADOW
	sun.shadow = readShadow();
#endif
	lighting.shadow = sun.shadow;
	lighting.direct = evaluateDirect(surface, sun);
#if defined(LIT_FILL_LIGHT) || defined(LIT_POINT_LIGHTS)
	lighting.direct += readAdditionalLighting(surface, lightColorScale);
#endif
	lighting.direct *= directOcclusion;
	lighting.indirect = evaluateIndirect(surface, readIndirect(surface, ambientOcclusion)) * (isEnergyNormalized ? RECIPROCAL_PI : 1.0);
	return lighting;
}
`;

// 환경 바탕빛이나 반사를 켠 몸의 readIndirect. (반구의 바탕빛은 해와 같은 단위라 빛 꼴이 ÷π 면 여기서 나누고, 환경의 빛은 방사 휘도라 나누지 않는다)
const LIT_INDIRECT_ANCHOR = LIT_LIGHTING_CHUNK.slice(0, LIT_LIGHTING_CHUNK.indexOf("Lighting readLighting("));
const LIT_INDIRECT_SCALE_ANCHOR = " * (isEnergyNormalized ? RECIPROCAL_PI : 1.0);\n	return lighting;";
const LIT_ENVIRONMENT_INDIRECT_CHUNK = `Indirect readIndirect(Surface surface, float visibility) {
	vec3 hemisphere = mix(groundColor, skyColor, surface.normal.y * 0.5 + 0.5) * (energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0);
	return readEnvironmentIndirect(surface, hemisphere, visibility, visibility);
}
`;

//==============================================================================
// Lit 의 빛 조각 고르기. (환경 바탕빛과 반사와 프로브를 모두 켜지 않았으면 LIT_LIGHTING_CHUNK 그대로)
//==============================================================================
/**
 * @param { boolean } isHarmonics - 환경의 구면 조화 함수를 바탕빛으로 받을지.
 * @param { boolean } isReflection - 환경 반사를 받을지.
 * @param { object | null } probeFeatures - 받을 프로브와 라이트맵. (readEnvironmentIndirectGlsl 의 꼴, 없으면 null)
 * @returns { string } GLSL.
 */
function readLitLightingChunk(isHarmonics, isReflection, probeFeatures) {
	if (!isHarmonics && !isReflection && probeFeatures === null) {
		return LIT_LIGHTING_CHUNK;
	}
	const lightingChunk = replaceShaderAnchor(LIT_LIGHTING_CHUNK, LIT_INDIRECT_ANCHOR, readEnvironmentIndirectGlsl(isHarmonics, isReflection, probeFeatures) + LIT_ENVIRONMENT_INDIRECT_CHUNK);
	return replaceShaderAnchor(lightingChunk, LIT_INDIRECT_SCALE_ANCHOR, ";\n	return lighting;");
}

// 모서리 어둠의 색을 받는 몸의 빛. (확산 바탕빛에는 채널마다의 보임을, 간접 반사광에는 지금처럼 보임 하나를 곱한다)
const LIT_OCCLUSION_DIRECT_ANCHOR = "	float directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - ambientOcclusion);\n";
const LIT_OCCLUSION_DIRECT_GLSL = "	vec3 occlusionColor = readAmbientOcclusionColor(ambientOcclusion, surface.baseColor);\n	vec3 directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - occlusionColor);\n";
const LIT_OCCLUSION_INDIRECT_ANCHOR = "	lighting.indirect = evaluateIndirect(surface, readIndirect(surface, ambientOcclusion))";
const LIT_OCCLUSION_INDIRECT_GLSL = "	Indirect occludedIndirect = readIndirect(surface, ambientOcclusion);\n	occludedIndirect.diffuse *= occlusionColor;\n	occludedIndirect.visibility = 1.0;\n	lighting.indirect = evaluateIndirect(surface, occludedIndirect)";

//==============================================================================
// Lit 의 빛 조각에 모서리 어둠의 색 넣기.
//==============================================================================
/**
 * @param { string } lightingChunk - readLitLightingChunk 의 결과.
 * @returns { string } GLSL.
 */
function insertLitOcclusionColor(lightingChunk) {
	return replaceShaderAnchor(replaceShaderAnchor(lightingChunk, LIT_OCCLUSION_DIRECT_ANCHOR, LIT_OCCLUSION_DIRECT_GLSL), LIT_OCCLUSION_INDIRECT_ANCHOR, LIT_OCCLUSION_INDIRECT_GLSL);
}

// 화면 공간 반사가 바꿀 몫을 적는 몸. (이 화소의 밝기 가운데 간접 반사의 몫을 1 에서 뺀 값을 알파에 적는다, screenreflection.js 의 섞기가 그 몫을 지우고 비친 색을 놓는다)
// - 환경 반사, 반사 프로브, 라이트맵의 반사는 간접광의 specular 다. 반구 바탕빛만 받는 몸은 specular 가 없고 금속의 바탕빛이 반사를 대신하고 있어 그것을 센다.
// - 안개를 받으면 안개빛 가운데 반사율만큼도 바꿀 몫이다. (비친 색이 제 안개를 들고 와 그 자리에 놓인다) 반사율은 섞기 셰이더와 같은 슐릭 식이다.
const LIT_REFLECTED_LIGHT_ANCHOR = "vec3 evaluateIndirect(Surface surface, Indirect indirect) {\n";
const LIT_REFLECTED_LIGHT_GLSL = "vec3 reflectedLight = vec3(0.0);\nvec3 evaluateIndirect(Surface surface, Indirect indirect) {\n	reflectedLight = indirect.specular * surface.occlusion;\n";
const LIT_REFLECTION_SHARE_FOG_ANCHOR = "#ifdef MESH_FOG\n	color = applyFog(color, surface.worldPosition);\n#endif\n";
const LIT_REFLECTION_SHARE_FOG_GLSL = `#ifdef MESH_FOG
	vec3 reflectanceBase = mix(vec3(0.04) * surface.specularTint, surface.baseColor, surface.metallic);
	vec3 reflectance = reflectanceBase + (max(vec3(1.0 - surface.roughness), reflectanceBase) - reflectanceBase) * pow(1.0 - clamp(dot(surface.normal, surface.viewDirection), 0.0, 1.0), 5.0);
	reflectedColor = applyFog(reflectedColor, surface.worldPosition) - applyFog(vec3(0.0), surface.worldPosition) * (1.0 - reflectance);
`;
const LIT_REFLECTION_SHARE_OUTPUT_ANCHOR = "	fragmentColor = vec4(outputColor, opacity);\n";
const LIT_REFLECTION_SHARE_OUTPUT_GLSL = "	const vec3 luminanceWeight = vec3(0.2126, 0.7152, 0.0722);\n	fragmentColor = vec4(outputColor, 1.0 - clamp(dot(reflectedColor, luminanceWeight) / max(dot(color, luminanceWeight), 0.00001), 0.0, 1.0));\n";

//==============================================================================
// 몸의 main 뒷부분에 화면 공간 반사가 바꿀 몫 넣기.
//==============================================================================
/**
 * @param { boolean } isHemisphere - 반구 바탕빛만 받는 몸인지.
 * @returns { string } GLSL.
 */
function readReflectionShareTail(isHemisphere) {
	const reflectedColor = `	vec3 reflectedColor = ${isHemisphere ? "lighting.indirect * surface.metallic" : "reflectedLight"};\n`;
	const tailChunk = replaceShaderAnchor(FRAGMENT_MAIN_TAIL_CHUNK, LIT_REFLECTION_SHARE_FOG_ANCHOR, reflectedColor + LIT_REFLECTION_SHARE_FOG_GLSL + LIT_REFLECTION_SHARE_FOG_ANCHOR.slice("#ifdef MESH_FOG\n".length));
	return replaceShaderAnchor(tailChunk, LIT_REFLECTION_SHARE_OUTPUT_ANCHOR, LIT_REFLECTION_SHARE_OUTPUT_GLSL);
}

// 재질에 조각이 없을 때의 빈 함수.
const DEFAULT_SURFACE_CHUNK = `void applySurface(inout Surface surface) {
}
`;
const DEFAULT_LIGHT_CHUNK = `void applyLight(Surface surface, inout Lighting lighting) {
}
`;

// 몸의 main. (표면 → 표면 조각 → 알파 시험 → 틴트 → 모형의 색 → 안개 → 내보내기)
const FRAGMENT_MAIN_HEAD_CHUNK = `#ifdef MESH_FOG
vec3 applyFog(vec3 color, vec3 position) {
	if (cameraPosition.w < 0.5) {
		return color;
	}
	return mix(color, fogColor, smoothstep(fogRange.x, fogRange.y, distance(cameraPosition.xyz, position)));
}
#endif
void main() {
	Surface surface = readSurface();
	applySurface(surface);
#ifdef MESH_ALPHA_TEST
	if (surface.alpha < alphaCutoff) {
		discard;
	}
#endif
	vec3 tintLinear = toLinear(tintColor.rgb);
	surface.baseColor = tintAmount < 0.0 ? surface.baseColor * tintLinear : mix(surface.baseColor, tintLinear, tintAmount);
`;
const LIT_MAIN_CHUNK = `	Lighting lighting = readLighting(surface);
	applyLight(surface, lighting);
	vec3 color = lighting.direct + lighting.indirect + surface.emission;
`;
const UNLIT_MAIN_CHUNK = `	vec3 color = surface.baseColor + surface.emission;
`;
const FRAGMENT_MAIN_TAIL_CHUNK = `#ifdef MESH_FOG
	color = applyFog(color, surface.worldPosition);
#endif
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

// 알파 시험 그림자 깊이. (몸과 같은 불투명도를 alphaCutoff 로 버린다, 재질 표면 조각이 바꾼 알파는 들지 않는다)
const DEPTH_ALPHA_TEST_VERTEX_BODY = `out vec2 surfaceUv;
out float surfaceTintAlpha;
void main() {
	ToonVertex vertex = readVertex();
	applyVertex(vertex);
	surfaceUv = vertex.uv;
	surfaceTintAlpha = vertex.tint.a;
	gl_Position = viewProjectionMatrix * vertex.modelMatrix * readSkinMatrix() * vec4(vertex.localPosition, 1.0);
}
`;
const DEPTH_ALPHA_TEST_FRAGMENT_CHUNK = `precision highp float;
in vec2 surfaceUv;
in float surfaceTintAlpha;
${MATERIAL_BLOCK_CHUNK}${MATERIAL_TEXTURE_CHUNK}void main() {
	vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
	float opacity = alpha * tintColor.a * surfaceTintAlpha;
#ifdef MESH_BASE_TEXTURE
	opacity *= texture(baseColorTexture, uv).a;
#endif
#ifdef MESH_OPACITY_TEXTURE
	opacity *= texture(opacityTexture, uv).r;
#endif
	if (opacity < alphaCutoff) {
		discard;
	}
}
`;


//==============================================================================
// 메시 꼴 셰이더의 패스 하나 소스 짓기. (LIT_MESH_SHADER, UNLIT_SHADER 의 소스 짓기, Shader.readProgramSources 가 푼 요청)
// - 깊이와 노멀 판은 재질과 상관없는 선의 판 프로그램이라 툰 셰이더의 것을 그대로 준다.
//==============================================================================
/**
 * @param { object } request - Shader.readProgramSources 가 푼 요청. ({ pass, material, instanceLayout, materialKeywordMask, sceneKeywordMask, isMorphed, isLodFaded, isAmbientOcclusion, isAlphaTested, colorSpace, indirectMode })
 * @param { Shader } shader - 키워드 이름표를 주는 셰이더.
 * @param { boolean } isLit - Lit 모형이면 true, Unlit 이면 false.
 * @param { boolean } [isLegacy] - 옛 겉모습 Lit 이면 true. (legacylitshader.js 의 조각으로 바꾼다, 기본 false)
 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (모르는 패스면 null)
 */
function composeMeshShaderSources(request, shader, isLit, isLegacy = false) {
	if (request.pass === ShaderPass.depthNormals) {
		const toonShader = ShaderLibrary.find("vanilla/toon");
		return toonShader !== null ? toonShader.readProgramSources(request) : null;
	}
	if (request.pass !== ShaderPass.forward && request.pass !== ShaderPass.shadowCaster) {
		return null;
	}
	const material = request.material;
	const instanceLayout = request.instanceLayout;
	const colorSpace = request.colorSpace !== undefined ? request.colorSpace : readEngineColorSpace();
	const vertexChunk = material !== null && material.getVertexChunk() !== "" ? material.getVertexChunk() : DEFAULT_VERTEX_CHUNK;
	// 값 그대로 올린 색 텍스처의 풀기, 꼭짓점 색, 알파 읽지 않기, 디졸브는 재질 낱말에 그 비트가 있을 때만 켠다. (모두 켬을 뜻하는 -1 은 켜지 않는다)
	const explicitMaterialKeywords = EXPLICIT_MATERIAL_KEYWORD_LIST.map((name) => request.materialKeywordMask >= 0 && (request.materialKeywordMask & shader.readMaterialKeywordBit(name)) !== 0);
	const [isEncodedColorTexture, isVertexColor, isOpaqueAlpha, isDissolved] = explicitMaterialKeywords;
	const isPlain = isLegacy && request.sceneKeywordMask >= 0 && (request.sceneKeywordMask & shader.readSceneKeywordBit("plainDraw")) !== 0;
	const vertexHeadChunk = isVertexColor ? replaceShaderAnchor(VERTEX_HEAD_CHUNK, VERTEX_COLOR_HEAD_ANCHOR, VERTEX_COLOR_HEAD_GLSL) : VERTEX_HEAD_CHUNK;
	let vertexStructChunk = request.isMorphed ? MORPH_VERTEX_STRUCT_CHUNK : VERTEX_STRUCT_CHUNK;
	if (isVertexColor) {
		vertexStructChunk = replaceShaderAnchor(vertexStructChunk, VERTEX_COLOR_READ_ANCHOR, VERTEX_COLOR_READ_GLSL);
		vertexStructChunk = isOpaqueAlpha ? vertexStructChunk : replaceShaderAnchor(vertexStructChunk, VERTEX_COLOR_ALPHA_ANCHOR, VERTEX_COLOR_ALPHA_GLSL);
	}
	const vertexHead = vertexHeadChunk + FRAME_BLOCK_CHUNK + VERTEX_COMMON_CHUNK + (instanceLayout !== null ? instanceLayout.readDeclarationSource() : "") + (request.isMorphed ? TOON_MORPH_GLSL : "") + vertexStructChunk + vertexChunk;
	const attributeLocationTable = System.Object.assign({}, ATTRIBUTE_LOCATIONS_3D);
	if (instanceLayout !== null) {
		for (const attribute of instanceLayout.getAttributes()) {
			if (attribute.location >= 0) {
				attributeLocationTable[attribute.name] = attribute.location;
			}
		}
	}
	const readFragment = (fragmentShader) => addColorSpaceDefine(request.isLodFaded ? insertLodFadeDither(fragmentShader) : fragmentShader, colorSpace);
	const disabledKeywordList = shader.readDisabledKeywordList(request.materialKeywordMask, request.sceneKeywordMask);
	// 환경 반사와 프로브와 화면 공간 반사가 바꿀 몫은 장면 낱말에 그 비트가 있을 때만 켠다. (모두 켬을 뜻하는 -1 은 켜지 않는다) 모서리 어둠의 색은 모서리 어둠을 받는 몸에만 켠다.
	const [isReflection, isReflectionProbe, isBlending, , isLightmap, isLightmapDirectional, isLightmapBicubic, isCharacterShadow, isShadowExtinction, isOcclusionColor, isReflectionShare] = LIT_EXPLICIT_KEYWORD_LIST.map((name) => {
		const isEnabled = isLit && request.sceneKeywordMask >= 0 && (request.sceneKeywordMask & shader.readSceneKeywordBit(name)) !== 0 && (name !== "ambientOcclusionColor" || request.isAmbientOcclusion === true);
		if (!isEnabled) {
			disabledKeywordList.push(name);
		}
		return isEnabled;
	});
	if (!isPlain) {
		disabledKeywordList.push("plainDraw");
	}
	disabledKeywordList.push(...EXPLICIT_MATERIAL_KEYWORD_LIST.filter((name, index) => !explicitMaterialKeywords[index]));
	let surfaceReadChunk = isLegacy ? LEGACY_LIT_SURFACE_CHUNK : SURFACE_CHUNK;
	surfaceReadChunk = isEncodedColorTexture ? replaceShaderAnchor(surfaceReadChunk, ENCODED_COLOR_TEXEL_ANCHOR, ENCODED_COLOR_TEXEL_GLSL) : surfaceReadChunk;
	surfaceReadChunk = isVertexColor ? replaceShaderAnchor(surfaceReadChunk, VERTEX_COLOR_SURFACE_ANCHOR, VERTEX_COLOR_SURFACE_GLSL) : surfaceReadChunk;
	surfaceReadChunk = isOpaqueAlpha ? replaceShaderAnchor(surfaceReadChunk, OPAQUE_ALPHA_ANCHOR, "") : surfaceReadChunk;
	const isHarmonics = isLit && !isLightmap && request.indirectMode === IndirectMode.sphericalHarmonics;
	const isLightProbe = isLit && !isLightmap && request.indirectMode === IndirectMode.lightProbe;
	const probeFeatures = isReflectionProbe || isLightProbe || isLightmap ? { isLightProbe: isLightProbe, isReflectionProbe: isReflectionProbe, isBlending: isBlending, isLightmap: isLightmap, isLightmapDirectional: isLightmapDirectional, isLightmapBicubic: isLightmapBicubic } : null;
	const defineList = shader.getMaterialKeywordList().concat(shader.getSceneKeywordList()).filter((name) => !disabledKeywordList.includes(name)).map((name) => `#define ${KEYWORD_DEFINE_TABLE[name]}\n`);
	// 디졸브: 정점 셰이더는 모형의 처음 자리와 텍스처 좌표를 넘기고, 그림자 깊이는 녹은 자리를 버린다. (툰과 같은 글)
	const readVertexBody = (body) => isDissolved ? replaceShaderAnchor(body, TOON_DISSOLVE_VERTEX_GLSL.anchor, TOON_DISSOLVE_VERTEX_GLSL.text) : body;
	const readDepthFragment = (body) => readFragment(isDissolved ? replaceShaderAnchor(body, DISSOLVE_DEPTH_ANCHOR, DISSOLVE_DEPTH_GLSL) : body);
	if (request.pass === ShaderPass.shadowCaster) {
		if (isPlain) {
			return { vertexShader: VERTEX_HEAD_CHUNK + FRAME_BLOCK_CHUNK + LEGACY_LIT_PLAIN_DEPTH_VERTEX_CHUNK, fragmentShader: DEPTH_FRAGMENT_SHADER, attributeLocationTable: attributeLocationTable };
		}
		if (!request.isAlphaTested) {
			return { vertexShader: addColorSpaceDefine(vertexHead + readVertexBody(DEPTH_VERTEX_BODY), colorSpace), fragmentShader: readDepthFragment(DEPTH_FRAGMENT_SHADER), attributeLocationTable: attributeLocationTable };
		}
		const depthDefines = isLegacy ? "#define MESH_OPACITY_TEXTURE\n" : defineList.filter((define) => define.includes("MESH_BASE_TEXTURE") || define.includes("MESH_OPACITY_TEXTURE")).join("");
		return { vertexShader: addColorSpaceDefine(vertexHead + readVertexBody(DEPTH_ALPHA_TEST_VERTEX_BODY), colorSpace), fragmentShader: readDepthFragment("#version 300 es\n" + depthDefines + DEPTH_ALPHA_TEST_FRAGMENT_CHUNK), attributeLocationTable: attributeLocationTable };
	}
	const uniformChunk = material !== null ? material.getUniformChunk() : "";
	const surfaceChunk = material !== null && material.getSurfaceChunk() !== "" ? material.getSurfaceChunk() : DEFAULT_SURFACE_CHUNK;
	let fragmentShader = "#version 300 es\n" + (request.isAmbientOcclusion && isLit ? "#define TOON_AMBIENT_OCCLUSION\n" : "") + defineList.join("") + "precision highp float;\nprecision highp sampler2DShadow;\n";
	fragmentShader += FRAME_BLOCK_CHUNK + (isLegacy ? LEGACY_LIT_FRAGMENT_INPUT_CHUNK : FRAGMENT_INPUT_CHUNK) + MATERIAL_BLOCK_CHUNK + (isLegacy ? LEGACY_LIT_TEXTURE_CHUNK + LEGACY_LIT_COLOR_CHUNK : MATERIAL_TEXTURE_CHUNK + COLOR_SPACE_CHUNK) + (isPlain ? LEGACY_LIT_PLAIN_VIEW_DIRECTION_CHUNK : VIEW_DIRECTION_CHUNK) + SURFACE_LIGHT_GLSL;
	const mainHeadChunk = isDissolved ? DISSOLVE_SAMPLER_GLSL + DISSOLVE_FRAGMENT_GLSL + replaceShaderAnchor(FRAGMENT_MAIN_HEAD_CHUNK, DISSOLVE_SURFACE_ANCHOR, DISSOLVE_SURFACE_ANCHOR + DISSOLVE_SURFACE_GLSL) : FRAGMENT_MAIN_HEAD_CHUNK;
	if (isLit) {
		const lightChunk = material !== null && material.getLightChunk() !== "" ? material.getLightChunk() : DEFAULT_LIGHT_CHUNK;
		const isEnvironment = isHarmonics || isReflection || probeFeatures !== null;
		const litLightingChunk = readLitLightingChunk(isHarmonics, isReflection, probeFeatures);
		const plainLightingChunk = isLegacy ? insertLegacyLitLighting(litLightingChunk, isEnvironment, isLightmap) : litLightingChunk;
		const isShadowRegion = isCharacterShadow || isShadowExtinction;
		const shadowChunk = isLegacy ? (isShadowRegion ? LEGACY_LIT_SHADOW_REGION_CHUNK : LEGACY_LIT_SHADOW_CHUNK) : (isShadowRegion ? SHADOW_REGION_GLSL : SUN_SHADOW_CHUNK);
		const plainEnvironmentChunk = isEnvironment ? readEnvironmentIndirectGlsl(isHarmonics, isReflection, probeFeatures) : "";
		const lightingChunk = isPlain ? plainEnvironmentChunk : isOcclusionColor ? insertLitOcclusionColor(plainLightingChunk) : plainLightingChunk;
		fragmentShader += TANGENT_NORMAL_GLSL + (isShadowExtinction ? replaceShaderAnchor(LIT_UNIFORM_CHUNK, "uniform sampler2DShadow shadowTexture;\n", "uniform highp sampler2D shadowTexture;\n") : LIT_UNIFORM_CHUNK) + "#ifdef MESH_SHADOW\n" + shadowChunk + "#endif\n" + AMBIENT_OCCLUSION_CHUNK + (isOcclusionColor ? AMBIENT_OCCLUSION_COLOR_GLSL : "") + (isReflectionShare ? replaceShaderAnchor(LIT_MODEL_GLSL, LIT_REFLECTED_LIGHT_ANCHOR, LIT_REFLECTED_LIGHT_GLSL) : LIT_MODEL_GLSL) + ADDITIONAL_LIGHTING_GLSL + lightingChunk;
		fragmentShader += isPlain ? surfaceReadChunk + readLegacyLitPlainMain(isEnvironment, isLightmap) : uniformChunk + surfaceReadChunk + surfaceChunk + lightChunk + mainHeadChunk + LIT_MAIN_CHUNK + (isReflectionShare ? readReflectionShareTail(!isEnvironment) : FRAGMENT_MAIN_TAIL_CHUNK);
	}
	else {
		fragmentShader += uniformChunk + surfaceReadChunk + surfaceChunk + mainHeadChunk + UNLIT_MAIN_CHUNK + FRAGMENT_MAIN_TAIL_CHUNK;
	}
	if (isLegacy) {
		const legacyVertexBody = isPlain ? readLegacyLitPlainVertex(isLightmap) : readVertexBody(LEGACY_LIT_VERTEX_BODY);
		const legacyShadowBody = isCharacterShadow ? replaceShaderAnchor(replaceShaderAnchor(legacyVertexBody, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL), LEGACY_LIT_CHARACTER_SHADOW_BODY_ANCHOR, LEGACY_LIT_CHARACTER_SHADOW_BODY_GLSL) : legacyVertexBody;
		return { vertexShader: addColorSpaceDefine((isPlain ? VERTEX_HEAD_CHUNK + FRAME_BLOCK_CHUNK : vertexHead) + legacyShadowBody, colorSpace), fragmentShader: readFragment(fragmentShader), attributeLocationTable: attributeLocationTable };
	}
	const solidVertexBody = readVertexBody(isVertexColor ? COLOR_SPACE_CHUNK + replaceShaderAnchor(SOLID_VERTEX_BODY, VERTEX_COLOR_OUTPUT_ANCHOR, VERTEX_COLOR_OUTPUT_GLSL) : SOLID_VERTEX_BODY);
	const vertexBody = isCharacterShadow ? replaceShaderAnchor(replaceShaderAnchor(solidVertexBody, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL), CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, CHARACTER_SHADOW_VERTEX_BODY_GLSL) : solidVertexBody;
	return { vertexShader: addColorSpaceDefine(vertexHead + vertexBody, colorSpace), fragmentShader: readFragment(fragmentShader), attributeLocationTable: attributeLocationTable };
}

// 메시 꼴 Lit 셰이더. (ShaderLibrary 의 "vanilla/litMesh", LitMaterial 이 쓴다)
const LIT_MESH_SHADER = new Shader({
	name: "vanilla/litMesh",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals],
	materialKeywordList: LIT_MATERIAL_KEYWORD_LIST,
	sceneKeywordList: LIT_SCENE_KEYWORD_LIST,
	samplerList: LIT_SAMPLER_LIST,
	indirectModeList: [IndirectMode.hemisphere, IndirectMode.sphericalHarmonics, IndirectMode.lightProbe, IndirectMode.lightmap, IndirectMode.directionalLightmap],
	composeSources: (request) => composeMeshShaderSources(request, LIT_MESH_SHADER, true),
});
ShaderLibrary.register(LIT_MESH_SHADER);

// 옛 겉모습 Lit 셰이더. (ShaderLibrary 의 "vanilla/legacyLit", LegacyLitMaterial 이 쓴다, SkinnedModelRenderer 가 그려 온 화면)
const LEGACY_LIT_SHADER = new Shader({
	name: "vanilla/legacyLit",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals],
	materialKeywordList: LEGACY_LIT_MATERIAL_KEYWORD_LIST,
	sceneKeywordList: LEGACY_LIT_SCENE_KEYWORD_LIST,
	samplerList: LEGACY_LIT_SAMPLER_LIST,
	indirectModeList: [IndirectMode.hemisphere, IndirectMode.sphericalHarmonics, IndirectMode.lightProbe, IndirectMode.lightmap, IndirectMode.directionalLightmap],
	composeSources: (request) => composeMeshShaderSources(request, LEGACY_LIT_SHADER, true, true),
});
ShaderLibrary.register(LEGACY_LIT_SHADER);

// Unlit 셰이더. (ShaderLibrary 의 "vanilla/unlit", UnlitMaterial 이 쓴다, 빛과 그림자를 받지 않는다)
const UNLIT_SHADER = new Shader({
	name: "vanilla/unlit",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals],
	materialKeywordList: UNLIT_MATERIAL_KEYWORD_LIST,
	sceneKeywordList: UNLIT_SCENE_KEYWORD_LIST,
	samplerList: UNLIT_SAMPLER_LIST,
	composeSources: (request) => composeMeshShaderSources(request, UNLIT_SHADER, false),
});
ShaderLibrary.register(UNLIT_SHADER);
