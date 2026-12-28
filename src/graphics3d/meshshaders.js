//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { addColorSpaceDefine, readEngineColorSpace } from "../core/graphic/colorspace.js";
import { ENVIRONMENT_INDIRECT_GLSL, ENVIRONMENT_REFLECTION_SAMPLER_NAME, LIGHTMAP_DIRECTION_SAMPLER_NAME, LIGHTMAP_SAMPLER_NAME, readEnvironmentIndirectGlsl, REFLECTION_PROBE_SAMPLER_NAME, replaceShaderAnchor } from "./environmentlight.js";
import { insertLegacyLitLighting, LEGACY_LIT_CHARACTER_SHADOW_BODY_ANCHOR, LEGACY_LIT_CHARACTER_SHADOW_BODY_GLSL, LEGACY_LIT_COLOR_CHUNK, LEGACY_LIT_FRAGMENT_INPUT_CHUNK, LEGACY_LIT_PLAIN_DEPTH_VERTEX_CHUNK, LEGACY_LIT_PLAIN_VIEW_DIRECTION_CHUNK, LEGACY_LIT_SHADOW_CHUNK, LEGACY_LIT_SHADOW_REGION_CHUNK, LEGACY_LIT_SURFACE_CHUNK, LEGACY_LIT_TEXTURE_CHUNK, LEGACY_LIT_VERTEX_BODY, readLegacyLitPlainMain, readLegacyLitPlainVertex } from "./legacylitshader.js";
import { ADDITIONAL_LIGHTING_GLSL, LIT_MODEL_GLSL, SURFACE_LIGHT_GLSL, TANGENT_NORMAL_GLSL } from "./litshader.js";
import { ATTRIBUTE_LOCATIONS_3D, insertInstanceMatrix } from "./renderer3d.js";
import { IndirectMode, readMaterialChunk, Shader, ShaderLibrary, ShaderPass } from "./shader.js";
import { SHADOW_PCSS_GLSL } from "./shadowmap.js";
import { liftSurfaceFields, rewriteSurfaceChunks } from "./surfacefield.js";
import { SKIN_HAIR_SWAY_GLSL, SKIN_SHADING_KEYWORD_DEFINE_TABLE, SKIN_SURFACE_GLSL, WRINKLE_CHANNEL_COUNT } from "./skinshader.js";
import { CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, CHARACTER_SHADOW_VERTEX_BODY_GLSL, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL, SHADOW_REGION_GLSL } from "./shadowregion.js";
import { DISSOLVE_FRAGMENT_GLSL, DISSOLVE_SAMPLER_GLSL } from "./toon/toondissolve.js";
import { AMBIENT_OCCLUSION_CHUNK, AMBIENT_OCCLUSION_COLOR_GLSL, COLOR_SPACE_CHUNK, DEFAULT_VERTEX_CHUNK, DEPTH_FRAGMENT_SHADER, DEPTH_VERTEX_BODY, FRAME_BLOCK_CHUNK, insertInstanceFade, insertLodFadeDither, INSTANCE_MATRIX_HEAD_ANCHOR, INSTANCE_MATRIX_POSITION, INSTANCE_MATRIX_TEXT, MORPH_VERTEX_STRUCT_CHUNK, SOLID_VERTEX_BODY, SUN_SHADOW_CHUNK, TOON_DISSOLVE_VERTEX_GLSL, TOON_MORPH_GLSL, VERTEX_COMMON_CHUNK, VERTEX_HEAD_CHUNK, VERTEX_STRUCT_CHUNK, VIEW_DIRECTION_CHUNK } from "./toon/toonrenderer.js";


//==============================================================================
// 메시 꼴 셰이딩 모형의 셰이더. (LitMaterial 의 "vanilla/litMesh", SkinMaterial 의 "vanilla/skinMesh", UnlitMaterial 의 "vanilla/unlit", LegacyLitMaterial 의 "vanilla/legacyLit")
// - 정점 셰이더는 툰 몸과 같은 글이다. (꼭짓점 꼴, 인스턴싱, 뼈대, 모프, 재질 정점 조각, 해 그림자 자리) 그래서 같은 모형을 어느 재질로 그려도 자리와 깊이가 같다.
// - 조각 셰이더는 공통 머리(프레임 블록, 재질 블록 MeshDrawMaterial, 색 공간, 표면 읽기, 안개)에 모형의 셈을 잇는다. Lit 은 litshader.js 의 PBR 셈과 추가 빛, 툰과 같은 그림자 받기를 쓴다.
//   사람 피부는 skinshader.js 의 부위 셈에 Lit 과 같은 장면 빛, 추가 빛, 그림자, 모서리 어둠, 간접광, 안개를 잇는다. (HumanSkinRenderer 의 "vanilla/skin" 과 같은 조각이라 부위의 셈이 같다)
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
//   표면의 자리, UV, 노멀, 보는 쪽은 짓는 마지막에 구조체 밖의 전역 변수로 올린다. 조각이 바꾼 값은 뒤의 셈이 그대로 따른다. 표면을 베끼는 조각은 구조체 그대로 짓는다. (surfacefield.js)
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
const SKIN_FEATURE_KEYWORD_LIST = ["skinDetail", "skinMicro", "skinWrinkle", "skinLayerNormal", "skinLayerColor"]; // 부위의 추가 텍스처. (SkinMaterial.refreshTextureKeywords 가 켠다)
const SKIN_EXPLICIT_KEYWORD_LIST = System.Object.keys(SKIN_SHADING_KEYWORD_DEFINE_TABLE); // 부위. (재질 낱말에 그 비트를 적었을 때만 켠다, 모두 켬을 뜻하는 -1 은 피부다)
const SKIN_MATERIAL_KEYWORD_LIST = ["baseTexture", "metallicRoughnessTexture", "normalMap", "occlusionTexture", "specularTexture", "opacityTexture", "alphaTest", ...EXPLICIT_MATERIAL_KEYWORD_LIST, ...SKIN_FEATURE_KEYWORD_LIST, ...SKIN_EXPLICIT_KEYWORD_LIST];
const LIT_SCENE_KEYWORD_LIST = ["shadow", "softShadow", "shadowCompare", "pointLights", "localShadow", "fillLight", "fog", "environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic", "characterShadow", "shadowExtinction", "ambientOcclusionColor", "reflectionShare"];
const LIT_EXPLICIT_KEYWORD_LIST = ["environmentReflection", "reflectionProbe", "reflectionProbeBlending", "reflectionProbeBoxProjection", "lightmap", "lightmapDirection", "lightmapBicubic", "characterShadow", "shadowExtinction", "ambientOcclusionColor", "reflectionShare"]; // 장면 낱말에 그 비트를 적었을 때만 켜는 키워드. (-1 은 켜지 않는다)
const SKIN_SCENE_KEYWORD_LIST = LIT_SCENE_KEYWORD_LIST.filter((name) => name !== "reflectionShare"); // 피부는 화면 공간 반사가 바꿀 몫을 적지 않는다.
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
	skinDetail: "SKIN_DETAIL",
	skinMicro: "SKIN_MICRO",
	skinWrinkle: "SKIN_WRINKLE",
	skinLayerNormal: "SKIN_LAYER_NORMAL",
	skinLayerColor: "SKIN_LAYER_COLOR",
	...SKIN_SHADING_KEYWORD_DEFINE_TABLE,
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
const SKIN_SAMPLER_LIST = [
	{ name: "baseColorTexture", keyword: "baseTexture", requires: null },
	{ name: "metallicRoughnessTexture", keyword: "metallicRoughnessTexture", requires: null },
	{ name: "normalMapTexture", keyword: "normalMap", requires: null },
	{ name: "occlusionTexture", keyword: "occlusionTexture", requires: null },
	{ name: "specularTexture", keyword: "specularTexture", requires: null },
	{ name: "opacityAlphaTexture", keyword: "opacityTexture", requires: null },
	{ name: "detailHeightTexture", keyword: "skinDetail", requires: null },
	{ name: "microTexture", keyword: "skinMicro", requires: null },
	{ name: "maskAtlasTexture", keyword: "skinWrinkle", requires: null },
	{ name: "layerNormalTexture", keyword: "skinLayerNormal", requires: null },
	{ name: "layerColorTexture", keyword: "skinLayerColor", requires: null },
	...LIT_SAMPLER_LIST.slice(LIT_SAMPLER_LIST.findIndex((sampler) => sampler.name === "shadowTexture")),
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

// 피부의 재질 블록. (앞의 열한 줄은 Lit 과 같고 뒤의 여덟 줄이 피부 값이다, 툰 재질 블록과 같은 크기, SkinMaterial.writeMeshMaterialBlock)
const SKIN_MATERIAL_BLOCK_CHUNK = MATERIAL_BLOCK_CHUNK.replace(/};\n$/, `	vec4 skinDetailFactors;
	vec4 skinSpecularFactors;
	vec4 skinMicroFactors;
	vec4 skinEyeFactors;
	vec4 skinHairLobeFactors;
	vec4 skinHairFactors;
	vec4 skinSwayFactors;
	vec4 reservedSkinFactors;
};
`);

// 피부의 재질 텍스처 선언. (켠 키워드의 것만, 머리카락의 카드 탄젠트는 정점 셰이더도 읽어 정밀도를 적지 않는다)
const SKIN_MATERIAL_TEXTURE_CHUNK = `#ifdef MESH_BASE_TEXTURE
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
#ifdef MESH_SPECULAR_TEXTURE
uniform sampler2D specularTexture;
#endif
#ifdef MESH_OPACITY_TEXTURE
uniform sampler2D opacityAlphaTexture;
#endif
#ifdef SKIN_DETAIL
uniform sampler2D detailHeightTexture;
#endif
#ifdef SKIN_MICRO
uniform sampler2D microTexture;
#endif
#ifdef SKIN_WRINKLE
uniform sampler2D maskAtlasTexture;
uniform vec3 wrinkleChannelWeights[${WRINKLE_CHANNEL_COUNT}];
#endif
#ifdef SKIN_LAYER_NORMAL
uniform sampler2D layerNormalTexture;
#endif
#ifdef SKIN_LAYER_COLOR
uniform sampler2D layerColorTexture;
#endif
`;

// 머리카락 흔들림의 정점 조각. (재질의 정점 조각 뒤에 모형 공간의 자리를 옮긴다, 몸과 그림자 깊이가 같다, 시각은 프레임 블록의 frameTime)
const SKIN_HAIR_SWAY_VERTEX_CHUNK = `${SKIN_MATERIAL_BLOCK_CHUNK}#ifdef SKIN_LAYER_NORMAL
uniform sampler2D layerNormalTexture;
#endif
${SKIN_HAIR_SWAY_GLSL}void applyHairSway(inout ToonVertex vertex) {
	if (skinSwayFactors.x > 0.0) {
		float strandCoordinate = clamp(vertex.uv.y, 0.0, 1.0);
#ifdef SKIN_LAYER_NORMAL
		strandCoordinate = textureLod(layerNormalTexture, vertex.uv, 0.0).a;
#endif
		vertex.localPosition += readHairSwayOffset(vertex.localPosition, strandCoordinate, skinSwayFactors.x, frameTime * skinSwayFactors.y);
	}
}
`;
const SKIN_HAIR_SWAY_VERTEX_ANCHOR = "	applyVertex(vertex);\n";
const SKIN_HAIR_SWAY_VERTEX_GLSL = "	applyVertex(vertex);\n	applyHairSway(vertex);\n";

// 피부의 텍스처와 값과 표면 읽기. (부위의 셈 SKIN_SURFACE_GLSL 이 읽는 함수와 이름, 주지 않은 텍스처는 셈이 그대로인 값)
// - 뒷면이든 앞면이든 노멀을 보는 쪽으로 뒤집는다. (양면인 머리카락 카드의 모형 노멀이 카드 면과 어긋난 자리도 빛을 받게, "vanilla/skin" 과 같다)
const SKIN_SURFACE_CHUNK = `#define normalStrength baseColorFactor.w
#define roughnessFactor surfaceFactors.y
#define detailStrength skinDetailFactors.x
#define detailTexelSize skinDetailFactors.y
#define cavityStrength skinDetailFactors.z
#define roughnessRange skinSpecularFactors.xy
#define specularStrength skinSpecularFactors.z
#define sheenStrength skinSpecularFactors.w
#define microTiling skinMicroFactors.x
#define microStrength skinMicroFactors.y
#define wrinkleNormalStrength skinMicroFactors.z
#define wrinkleColorStrength skinMicroFactors.w
#define wrinkleTileMask int(skinSwayFactors.z + 0.5)
#define eyeIrisRadius skinEyeFactors.x
#define eyePupilRadius skinEyeFactors.y
#define eyeIrisDepth skinEyeFactors.z
#define eyeClosure skinEyeFactors.w
#define hairSpecularShift skinHairLobeFactors.xy
#define hairSpecularPower skinHairLobeFactors.zw
#define hairSpecularIntensity skinHairFactors.xyz
#define hairRootShade skinHairFactors.w
vec3 readSkinColorTexel(vec3 color, float isEncoded) {
#ifndef VANILLA_COLOR_SPACE_LINEAR
	return isEncoded > 0.5 ? toLinear(color) : color;
#elif defined(MESH_ENCODED_COLOR_TEXTURE)
	return isEncoded > 1.5 ? toLinear(color) : color;
#else
	return color;
#endif
}
vec3 decodeSkinBaseColor(vec3 color) {
	return readSkinColorTexel(color, surfaceFactors.z);
}
vec3 decodeSkinLayerColor(vec3 color) {
	return readSkinColorTexel(color, 1.0);
}
vec3 readSkinTint() {
#ifdef MESH_VERTEX_COLOR
	return surfaceColor * toLinear(surfaceTint.rgb) * baseColorFactor.rgb;
#else
	return toLinear(surfaceColor) * toLinear(surfaceTint.rgb) * baseColorFactor.rgb;
#endif
}
vec4 readSkinBaseColorTexel(vec2 uv) {
#ifdef MESH_BASE_TEXTURE
	return texture(baseColorTexture, uv);
#else
	return vec4(1.0);
#endif
}
vec3 readSkinNormalMap(vec2 uv) {
#ifdef MESH_NORMAL_MAP
	vec3 tangentNormal = texture(normalMapTexture, uv).xyz * 2.0 - 1.0;
	// 두 채널(BC5) 노멀 맵이면 xy 에서 z 를 되살린다.
	if (emissiveFactor.w > 0.5) {
		tangentNormal.z = sqrt(max(0.0, 1.0 - dot(tangentNormal.xy, tangentNormal.xy)));
	}
	return tangentNormal;
#else
	return vec3(0.0, 0.0, 1.0);
#endif
}
float readSkinSpecularMap(vec2 uv) {
#ifdef MESH_SPECULAR_TEXTURE
	return texture(specularTexture, uv).r;
#else
	return 1.0;
#endif
}
float readSkinRoughnessMap(vec2 uv) {
#ifdef MESH_METALLIC_ROUGHNESS_TEXTURE
	return texture(metallicRoughnessTexture, uv).g;
#else
	return 1.0;
#endif
}
float readSkinOcclusionMap(vec2 uv) {
#ifdef MESH_OCCLUSION_TEXTURE
	return texture(occlusionTexture, uv).r;
#else
	return 1.0;
#endif
}
float readSkinDetailHeight(vec2 uv) {
#ifdef SKIN_DETAIL
	return texture(detailHeightTexture, uv).r;
#else
	return 0.0;
#endif
}
float readSkinDetailHeightAverage(vec2 uv) {
#ifdef SKIN_DETAIL
	return textureLod(detailHeightTexture, uv, 4.0).r;
#else
	return 0.0;
#endif
}
vec4 readSkinMicro(vec2 uv) {
#ifdef SKIN_MICRO
	return texture(microTexture, uv);
#else
	return vec4(0.5, 0.5, 1.0, 1.0);
#endif
}
vec4 readSkinLayerNormal(vec2 uv) {
#ifdef SKIN_LAYER_NORMAL
	return texture(layerNormalTexture, uv);
#elif defined(SKIN_HAIR) || defined(SKIN_FACIAL_HAIR)
	return vec4(0.5, 1.0, 0.5, clamp(uv.y, 0.0, 1.0));
#else
	return vec4(0.5, 0.5, 1.0, 1.0);
#endif
}
vec4 readSkinLayerColor(vec2 uv) {
#ifdef SKIN_LAYER_COLOR
	return texture(layerColorTexture, uv);
#else
	return vec4(1.0);
#endif
}
bool isSkinWrinkled() {
	return wrinkleTileMask != 0;
}
${SKIN_SURFACE_GLSL}SkinSurface skinSurface;
SkinLighting skinLighting;
vec3 skinIrradiance;
Surface readSurface() {
	Surface surface;
	vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
	surface.localPosition = localPosition;
	surface.worldPosition = worldPosition;
	surface.viewDirection = readViewDirection();
	surface.uv = surfaceUv;
	surface.uv1 = surfaceUv1;
	surface.geometryNormal = normalize(worldNormal);
	if (dot(surface.geometryNormal, surface.viewDirection) < 0.0) {
		surface.geometryNormal = -surface.geometryNormal;
	}
	mat3 tangentFrame = computeSkinTangentFrame(surface.geometryNormal, worldPosition, uv);
	skinSurface = readSkinSurface(uv, surface.geometryNormal, surface.viewDirection, tangentFrame);
	surface.alpha = alpha * tintColor.a * surfaceTint.a;
#ifndef MESH_OPAQUE_ALPHA
	surface.alpha *= skinSurface.coverage;
#endif
#ifdef MESH_OPACITY_TEXTURE
	surface.alpha *= texture(opacityAlphaTexture, uv).a;
#endif
#if defined(SKIN_HAIR_MODEL)
	surface.baseColor = skinSurface.albedo;
#elif defined(SKIN_OCCLUSION) || defined(SKIN_FLUID)
	// 차폐와 유체의 짙기는 바탕색 인자의 빨강이다. (차폐는 검게 섞고, 유체는 반짝임을 반만 얹는다)
	surface.baseColor = vec3(0.0);
	surface.alpha *= baseColorFactor.r;
#ifdef SKIN_FLUID
	surface.alpha *= 0.5;
#endif
#else
	surface.baseColor = skinSurface.albedo * readSkinTint();
#endif
	surface.emission = emissiveFactor.rgb + toLinear(emissiveColor.rgb) * emissiveColor.a + toLinear(surfaceEmissive.rgb) * surfaceEmissive.a;
	surface.normal = skinNormal;
	surface.metallic = 0.0;
	surface.roughness = skinSurface.roughness;
	surface.occlusion = skinSurface.occlusion;
	surface.specularTint = vec3(skinSurface.fresnelBase / 0.04);
#ifdef SKIN_FRINGE
	// 컷아웃이 버린 옅은 가장자리만 섞는다.
	if (skinSurface.coverage >= 0.5 || skinSurface.coverage < 0.03) {
		discard;
	}
	surface.alpha *= 2.0;
#endif
	return surface;
}
// 추가 빛의 고리(readAdditionalLighting)가 빛마다 부른다. (피부의 조도와 반사는 나눠 모아 돌려주는 값은 0 이다, 빛의 감싸기 값은 부위의 셈이 스스로 감싸서 읽지 않는다)
vec3 evaluateDirectWithCosine(Surface surface, vec3 lightDirection, vec3 lightColor, float lightShadow, float normalDotLight) {
	addSkinLight(skinLighting, skinSurface, lightDirection, lightColor, lightShadow);
	return vec3(0.0);
}
vec3 evaluateDirect(Surface surface, vec3 lightDirection, vec3 lightColor, float lightShadow) {
	return evaluateDirectWithCosine(surface, lightDirection, lightColor, lightShadow, 0.0);
}
`;

// 환경을 받지 않는 피부의 간접광. (하늘과 땅 반구를 바탕빛으로 받고 비춘다)
const SKIN_HEMISPHERE_CHUNK = `vec3 readSkinHemisphere(vec3 direction) {
	return mix(groundColor, skyColor, direction.y * 0.5 + 0.5) * (energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0);
}
`;
const SKIN_HEMISPHERE_INDIRECT_CHUNK = `Indirect readEnvironmentIndirect(Surface surface, vec3 hemisphere, float diffuseVisibility, float specularVisibility) {
	return composeEnvironmentIndirect(surface, hemisphere, readSkinHemisphere(reflect(-surface.viewDirection, surface.normal)), diffuseVisibility, specularVisibility);
}
`;

// 피부의 빛. (장면 빛의 단위는 툰과 같다, 확산이 바탕색 x 색 x N.L 이 되는 꼴로 모은다, 표면 조각과 틴트가 바꾼 바탕색과 노멀과 거칠기를 쓴다)
const SKIN_LIGHTING_CHUNK = `Lighting readLighting(Surface surface) {
	Lighting lighting;
	lighting.shadow = 1.0;
	lighting.direct = vec3(0.0);
	lighting.indirect = vec3(0.0);
	skinIrradiance = vec3(0.0);
#ifndef SKIN_OCCLUSION
	skinSurface.albedo = surface.baseColor;
	skinNormal = surface.normal;
	skinSurface.roughness = surface.roughness;
	skinSurface.occlusion = surface.occlusion;
	float lightColorScale = energyNormalized > 0.5 ? RECIPROCAL_PI : 1.0;
	float ambientOcclusion = readAmbientOcclusion();
#ifdef TOON_AMBIENT_OCCLUSION_COLOR
	vec3 occlusionColor = readAmbientOcclusionColor(ambientOcclusion, surface.baseColor);
#else
	vec3 occlusionColor = vec3(ambientOcclusion);
#endif
	vec3 directOcclusion = 1.0 - ambientOcclusionDirectLightingStrength * (1.0 - occlusionColor);
#ifdef MESH_SHADOW
	lighting.shadow = readShadow();
#endif
	skinLighting = SkinLighting(vec3(0.0), vec3(0.0));
	addSkinLight(skinLighting, skinSurface, -normalize(sunDirection), sunColor * lightColorScale, lighting.shadow);
#if defined(LIT_FILL_LIGHT) || defined(LIT_POINT_LIGHTS)
	readAdditionalLighting(surface, lightColorScale);
#endif
	skinLighting.irradiance *= directOcclusion;
	skinLighting.specular *= directOcclusion;
	addSkinIndirect(skinLighting, skinSurface, vec3(0.0), vec3(0.0));
	Indirect indirect = readEnvironmentIndirect(surface, readSkinHemisphere(skinSurface.diffuseNormal), 1.0, ambientOcclusion);
	SkinLighting indirectLighting = SkinLighting(vec3(0.0), vec3(0.0));
	addSkinIndirect(indirectLighting, skinSurface, indirect.diffuse * occlusionColor, indirect.specular);
	skinIrradiance = skinLighting.irradiance + indirectLighting.irradiance;
	lighting.direct = skinLighting.irradiance * skinSurface.albedo + skinLighting.specular;
	lighting.indirect = indirectLighting.irradiance * skinSurface.albedo + indirectLighting.specular;
#endif
	return lighting;
}
`;

// 표면 아래 흐림 패스의 내보내기. (0 확산 조도와 흐림의 몫, 1 바탕색 x 이 화소에 남는 몫, subsurfacescatteringpass.js 가 흐려 씬에 더한다)
const FRAGMENT_COLOR_OUTPUT = "out vec4 fragmentColor;\n";
const SKIN_SUBSURFACE_OUTPUT = "layout(location = 0) out vec4 irradianceOutput;\nlayout(location = 1) out vec4 albedoOutput;\n";
const SKIN_SUBSURFACE_MAIN_CHUNK = `	readLighting(surface);
	float remainder = colorScale;
#ifdef MESH_FOG
	remainder *= (applyFog(vec3(1.0), surface.worldPosition) - applyFog(vec3(0.0), surface.worldPosition)).x;
#endif
	irradianceOutput = vec4(skinIrradiance, clamp(skinDetailFactors.w, 0.0, 1.0));
	albedoOutput = vec4(surface.baseColor * remainder, 1.0);
}
`;

// 피부의 알파 시험 그림자 깊이. (바탕색 텍스처의 알파와 오파시티 맵의 알파)
const SKIN_DEPTH_ALPHA_TEST_FRAGMENT_CHUNK = `precision highp float;
in vec2 surfaceUv;
in float surfaceTintAlpha;
${SKIN_MATERIAL_BLOCK_CHUNK}#ifdef MESH_BASE_TEXTURE
uniform sampler2D baseColorTexture;
#endif
#ifdef MESH_OPACITY_TEXTURE
uniform sampler2D opacityAlphaTexture;
#endif
void main() {
	vec2 uv = surfaceUv * uvTransform.zw + uvTransform.xy;
	float opacity = alpha * tintColor.a * surfaceTintAlpha;
#ifdef MESH_BASE_TEXTURE
	opacity *= texture(baseColorTexture, uv).a;
#endif
#ifdef MESH_OPACITY_TEXTURE
	opacity *= texture(opacityAlphaTexture, uv).a;
#endif
	if (opacity < alphaCutoff) {
		discard;
	}
}
`;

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
	float sunShadow = 1.0;
#ifdef MESH_SHADOW
	sunShadow = readShadow();
#endif
	lighting.shadow = sunShadow;
	lighting.direct = evaluateDirect(surface, -normalize(sunDirection), sunColor * lightColorScale, sunShadow);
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
// 피부의 간접광 조각 고르기. (환경 바탕빛, 반사, 프로브, 라이트맵을 고른 만큼만, 없으면 하늘과 땅 반구)
// - 바탕빛은 확산 노멀로, 반사는 디테일까지 건 노멀로 받는다. (살갗의 바탕빛은 모공보다 부드럽다)
//==============================================================================
/**
 * @param { boolean } isHarmonics - 환경의 구면 조화 함수를 바탕빛으로 받을지.
 * @param { boolean } isReflection - 환경 반사를 받을지.
 * @param { object | null } probeFeatures - 받을 프로브와 라이트맵. (없으면 null)
 * @returns { string } GLSL.
 */
function readSkinIndirectChunk(isHarmonics, isReflection, probeFeatures) {
	if (!isHarmonics && !isReflection && probeFeatures === null) {
		return ENVIRONMENT_INDIRECT_GLSL + SKIN_HEMISPHERE_CHUNK + SKIN_HEMISPHERE_INDIRECT_CHUNK;
	}
	const environmentChunk = readEnvironmentIndirectGlsl(isHarmonics, isReflection, probeFeatures);
	return SKIN_HEMISPHERE_CHUNK + environmentChunk.replaceAll("Irradiance(surface.normal)", "Irradiance(skinSurface.diffuseNormal)").replaceAll("Irradiance(surface.uv1, surface.normal,", "Irradiance(surface.uv1, skinSurface.diffuseNormal,");
}

//==============================================================================
// 메시 꼴 셰이더의 패스 하나 소스 짓기. (LIT_MESH_SHADER, SKIN_MESH_SHADER, UNLIT_SHADER 의 소스 짓기, Shader.readProgramSources 가 푼 요청)
// - 깊이와 노멀 판은 재질과 상관없는 선의 판 프로그램이라 툰 셰이더의 것을 그대로 준다.
//==============================================================================
/**
 * @param { object } request - Shader.readProgramSources 가 푼 요청. ({ pass, material, instanceLayout, materialKeywordMask, sceneKeywordMask, isMorphed, isLodFaded, isAmbientOcclusion, isAlphaTested, colorSpace, indirectMode })
 * @param { Shader } shader - 키워드 이름표를 주는 셰이더.
 * @param { boolean } isLit - 빛을 받는 모형(Lit, 피부)이면 true, Unlit 이면 false.
 * @param { boolean } [isSkin] - 사람 피부 모형인지. (기본 false)
 * @param { boolean } [isLegacy] - 옛 겉모습 Lit 이면 true. (legacylitshader.js 의 조각으로 바꾼다, 기본 false)
 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (모르는 패스면 null)
 */
function composeMeshShaderSources(request, shader, isLit, isSkin = false, isLegacy = false) {
	if (request.pass === ShaderPass.depthNormals) {
		const toonShader = ShaderLibrary.find("vanilla/toon");
		return toonShader !== null ? toonShader.readProgramSources(request) : null;
	}
	const isSubsurface = isSkin && request.pass === ShaderPass.subsurface;
	if (request.pass !== ShaderPass.forward && request.pass !== ShaderPass.shadowCaster && !isSubsurface) {
		return null;
	}
	const material = request.material;
	const instanceLayout = request.instanceLayout;
	const colorSpace = request.colorSpace !== undefined ? request.colorSpace : readEngineColorSpace();
	const vertexChunk = readMaterialChunk(material !== null ? material.getVertexChunk() : "", DEFAULT_VERTEX_CHUNK);
	// 값 그대로 올린 색 텍스처의 풀기, 꼭짓점 색, 알파 읽지 않기, 디졸브는 재질 낱말에 그 비트가 있을 때만 켠다. (모두 켬을 뜻하는 -1 은 켜지 않는다)
	const explicitMaterialKeywords = EXPLICIT_MATERIAL_KEYWORD_LIST.map((name) => request.materialKeywordMask >= 0 && (request.materialKeywordMask & shader.readMaterialKeywordBit(name)) !== 0);
	const [isEncodedColorTexture, isVertexColor, isOpaqueAlpha, isDissolved] = explicitMaterialKeywords;
	// 피부의 부위. (적었을 때만, 머리카락은 정점 셰이더가 흔들림도 건다)
	const skinShadingKeywords = isSkin ? SKIN_EXPLICIT_KEYWORD_LIST.filter((name) => request.materialKeywordMask >= 0 && (request.materialKeywordMask & shader.readMaterialKeywordBit(name)) !== 0) : [];
	const isHairSwayed = skinShadingKeywords.includes("skinHair");
	const isPlain = isLegacy && request.sceneKeywordMask >= 0 && (request.sceneKeywordMask & shader.readSceneKeywordBit("plainDraw")) !== 0;
	const vertexHeadChunk = isVertexColor ? replaceShaderAnchor(VERTEX_HEAD_CHUNK, VERTEX_COLOR_HEAD_ANCHOR, VERTEX_COLOR_HEAD_GLSL) : VERTEX_HEAD_CHUNK;
	let vertexStructChunk = request.isMorphed ? MORPH_VERTEX_STRUCT_CHUNK : VERTEX_STRUCT_CHUNK;
	if (isVertexColor) {
		vertexStructChunk = replaceShaderAnchor(vertexStructChunk, VERTEX_COLOR_READ_ANCHOR, VERTEX_COLOR_READ_GLSL);
		vertexStructChunk = isOpaqueAlpha ? vertexStructChunk : replaceShaderAnchor(vertexStructChunk, VERTEX_COLOR_ALPHA_ANCHOR, VERTEX_COLOR_ALPHA_GLSL);
	}
	const vertexHead = vertexHeadChunk + FRAME_BLOCK_CHUNK + VERTEX_COMMON_CHUNK + (instanceLayout !== null ? instanceLayout.readDeclarationSource() : "") + (request.isMorphed ? TOON_MORPH_GLSL : "") + insertInstanceMatrix(vertexStructChunk, instanceLayout, INSTANCE_MATRIX_HEAD_ANCHOR, INSTANCE_MATRIX_TEXT, INSTANCE_MATRIX_POSITION) + vertexChunk + (isHairSwayed ? SKIN_HAIR_SWAY_VERTEX_CHUNK : "");
	const attributeLocationTable = System.Object.assign({}, ATTRIBUTE_LOCATIONS_3D);
	if (instanceLayout !== null) {
		for (const attribute of instanceLayout.getAttributes()) {
			if (attribute.location >= 0) {
				attributeLocationTable[attribute.name] = attribute.location;
			}
		}
	}
	const readFragment = (fragmentShader) => addColorSpaceDefine(insertInstanceFade(request.isLodFaded ? insertLodFadeDither(fragmentShader) : fragmentShader, instanceLayout), colorSpace);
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
	disabledKeywordList.push(...SKIN_EXPLICIT_KEYWORD_LIST.filter((name) => !skinShadingKeywords.includes(name)));
	let surfaceReadChunk = isLegacy ? LEGACY_LIT_SURFACE_CHUNK : SURFACE_CHUNK;
	surfaceReadChunk = isEncodedColorTexture ? replaceShaderAnchor(surfaceReadChunk, ENCODED_COLOR_TEXEL_ANCHOR, ENCODED_COLOR_TEXEL_GLSL) : surfaceReadChunk;
	surfaceReadChunk = isVertexColor ? replaceShaderAnchor(surfaceReadChunk, VERTEX_COLOR_SURFACE_ANCHOR, VERTEX_COLOR_SURFACE_GLSL) : surfaceReadChunk;
	surfaceReadChunk = isOpaqueAlpha ? replaceShaderAnchor(surfaceReadChunk, OPAQUE_ALPHA_ANCHOR, "") : surfaceReadChunk;
	const isHarmonics = isLit && !isLightmap && request.indirectMode === IndirectMode.sphericalHarmonics;
	const isLightProbe = isLit && !isLightmap && request.indirectMode === IndirectMode.lightProbe;
	const probeFeatures = isReflectionProbe || isLightProbe || isLightmap ? { isLightProbe: isLightProbe, isReflectionProbe: isReflectionProbe, isBlending: isBlending, isLightmap: isLightmap, isLightmapDirectional: isLightmapDirectional, isLightmapBicubic: isLightmapBicubic } : null;
	const defineList = shader.getMaterialKeywordList().concat(shader.getSceneKeywordList()).filter((name) => !disabledKeywordList.includes(name)).map((name) => `#define ${KEYWORD_DEFINE_TABLE[name]}\n`);
	// 디졸브: 정점 셰이더는 모형의 처음 자리와 텍스처 좌표를 넘기고, 그림자 깊이는 녹은 자리를 버린다. (툰과 같은 글)
	const readSwayedVertexBody = (body) => isHairSwayed ? replaceShaderAnchor(body, SKIN_HAIR_SWAY_VERTEX_ANCHOR, SKIN_HAIR_SWAY_VERTEX_GLSL) : body;
	const readVertexBody = (body) => readSwayedVertexBody(isDissolved ? replaceShaderAnchor(body, TOON_DISSOLVE_VERTEX_GLSL.anchor, TOON_DISSOLVE_VERTEX_GLSL.text) : body);
	// 머리카락의 정점 셰이더는 가닥 좌표 텍스처를 읽을지를 정의로 안다. (그 밖의 정점 셰이더에는 넣지 않는다)
	const readVertex = (vertexShader) => addColorSpaceDefine(isHairSwayed && (request.materialKeywordMask & shader.readMaterialKeywordBit("skinLayerNormal")) !== 0 ? vertexShader.replace("#version 300 es\n", `#version 300 es\n#define ${KEYWORD_DEFINE_TABLE.skinLayerNormal}\n`) : vertexShader, colorSpace);
	const readDepthFragment = (body) => readFragment(isDissolved ? replaceShaderAnchor(body, DISSOLVE_DEPTH_ANCHOR, DISSOLVE_DEPTH_GLSL) : body);
	if (request.pass === ShaderPass.shadowCaster) {
		if (isPlain) {
			return { vertexShader: VERTEX_HEAD_CHUNK + FRAME_BLOCK_CHUNK + LEGACY_LIT_PLAIN_DEPTH_VERTEX_CHUNK, fragmentShader: DEPTH_FRAGMENT_SHADER, attributeLocationTable: attributeLocationTable };
		}
		if (!request.isAlphaTested) {
			return { vertexShader: readVertex(vertexHead + readVertexBody(DEPTH_VERTEX_BODY)), fragmentShader: readDepthFragment(DEPTH_FRAGMENT_SHADER), attributeLocationTable: attributeLocationTable };
		}
		const depthDefines = isLegacy ? "#define MESH_OPACITY_TEXTURE\n" : defineList.filter((define) => define.includes("MESH_BASE_TEXTURE") || define.includes("MESH_OPACITY_TEXTURE")).join("");
		return { vertexShader: readVertex(vertexHead + readVertexBody(DEPTH_ALPHA_TEST_VERTEX_BODY)), fragmentShader: readDepthFragment("#version 300 es\n" + depthDefines + (isSkin ? SKIN_DEPTH_ALPHA_TEST_FRAGMENT_CHUNK : DEPTH_ALPHA_TEST_FRAGMENT_CHUNK)), attributeLocationTable: attributeLocationTable };
	}
	// 표면의 자리와 UV 와 노멀은 전역 변수로 올린다. (조각이 표면을 베껴 쓰면 구조체 그대로, surfacefield.js)
	const materialChunks = [readMaterialChunk(material !== null ? material.getUniformChunk() : ""), readMaterialChunk(material !== null ? material.getSurfaceChunk() : "", DEFAULT_SURFACE_CHUNK), readMaterialChunk(material !== null && isLit ? material.getLightChunk() : "", DEFAULT_LIGHT_CHUNK)];
	const exactChunks = rewriteSurfaceChunks(materialChunks, "Surface", "Lighting");
	const [uniformChunk, surfaceChunk, lightChunk] = exactChunks !== null ? exactChunks : materialChunks;
	const readSurfaceFragment = (fragmentShader) => readFragment(exactChunks !== null ? liftSurfaceFields(fragmentShader, "Surface") : fragmentShader);
	let fragmentShader = "#version 300 es\n" + (request.isAmbientOcclusion && isLit ? "#define TOON_AMBIENT_OCCLUSION\n" : "") + defineList.join("") + "precision highp float;\nprecision highp sampler2DShadow;\n";
	const inputChunk = isSubsurface ? replaceShaderAnchor(FRAGMENT_INPUT_CHUNK, FRAGMENT_COLOR_OUTPUT, SKIN_SUBSURFACE_OUTPUT) : (isLegacy ? LEGACY_LIT_FRAGMENT_INPUT_CHUNK : FRAGMENT_INPUT_CHUNK);
	const materialChunk = isSkin ? SKIN_MATERIAL_BLOCK_CHUNK + SKIN_MATERIAL_TEXTURE_CHUNK : MATERIAL_BLOCK_CHUNK + (isLegacy ? LEGACY_LIT_TEXTURE_CHUNK : MATERIAL_TEXTURE_CHUNK);
	fragmentShader += FRAME_BLOCK_CHUNK + inputChunk + materialChunk + (isLegacy ? LEGACY_LIT_COLOR_CHUNK : COLOR_SPACE_CHUNK) + (isPlain ? LEGACY_LIT_PLAIN_VIEW_DIRECTION_CHUNK : VIEW_DIRECTION_CHUNK) + SURFACE_LIGHT_GLSL;
	const mainHeadChunk = isDissolved ? DISSOLVE_SAMPLER_GLSL + DISSOLVE_FRAGMENT_GLSL + replaceShaderAnchor(FRAGMENT_MAIN_HEAD_CHUNK, DISSOLVE_SURFACE_ANCHOR, DISSOLVE_SURFACE_ANCHOR + DISSOLVE_SURFACE_GLSL) : FRAGMENT_MAIN_HEAD_CHUNK;
	if (isSkin) {
		fragmentShader += (isShadowExtinction ? replaceShaderAnchor(LIT_UNIFORM_CHUNK, "uniform sampler2DShadow shadowTexture;\n", "uniform highp sampler2D shadowTexture;\n") : LIT_UNIFORM_CHUNK) + "#ifdef MESH_SHADOW\n" + (isCharacterShadow || isShadowExtinction ? SHADOW_REGION_GLSL : SUN_SHADOW_CHUNK) + "#endif\n" + AMBIENT_OCCLUSION_CHUNK + (isOcclusionColor ? AMBIENT_OCCLUSION_COLOR_GLSL : "");
		fragmentShader += SKIN_SURFACE_CHUNK + ADDITIONAL_LIGHTING_GLSL + readSkinIndirectChunk(isHarmonics, isReflection, probeFeatures) + SKIN_LIGHTING_CHUNK;
		fragmentShader += uniformChunk + surfaceChunk + lightChunk + mainHeadChunk + (isSubsurface ? SKIN_SUBSURFACE_MAIN_CHUNK : LIT_MAIN_CHUNK + FRAGMENT_MAIN_TAIL_CHUNK);
	}
	else if (isLit) {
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
		return { vertexShader: addColorSpaceDefine((isPlain ? VERTEX_HEAD_CHUNK + FRAME_BLOCK_CHUNK : vertexHead) + legacyShadowBody, colorSpace), fragmentShader: readSurfaceFragment(fragmentShader), attributeLocationTable: attributeLocationTable };
	}
	const solidVertexBody = readVertexBody(isVertexColor ? COLOR_SPACE_CHUNK + replaceShaderAnchor(SOLID_VERTEX_BODY, VERTEX_COLOR_OUTPUT_ANCHOR, VERTEX_COLOR_OUTPUT_GLSL) : SOLID_VERTEX_BODY);
	const vertexBody = isCharacterShadow ? replaceShaderAnchor(replaceShaderAnchor(solidVertexBody, CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR, CHARACTER_SHADOW_VERTEX_HEAD_GLSL), CHARACTER_SHADOW_VERTEX_BODY_ANCHOR, CHARACTER_SHADOW_VERTEX_BODY_GLSL) : solidVertexBody;
	return { vertexShader: readVertex(vertexHead + vertexBody), fragmentShader: readSurfaceFragment(fragmentShader), attributeLocationTable: attributeLocationTable };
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

// 메시 꼴 사람 피부 셰이더. (ShaderLibrary 의 "vanilla/skinMesh", SkinMaterial 이 쓴다)
// - 부위는 재질 키워드 skinEye, skinHair, skinOcclusion, skinFluid, skinFacialHair 다. (아무것도 없으면 피부) skinFringe 는 머리카락의 옅은 가장자리를 섞는 패스다.
// - subsurface 패스는 확산 조도와 바탕색을 나눠 낸다. (PostProcessStack.setSubsurfaceScattering 이 켠 표면 아래 흐림)
const SKIN_MESH_SHADER = new Shader({
	name: "vanilla/skinMesh",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals, ShaderPass.subsurface],
	materialKeywordList: SKIN_MATERIAL_KEYWORD_LIST,
	sceneKeywordList: SKIN_SCENE_KEYWORD_LIST,
	samplerList: SKIN_SAMPLER_LIST,
	indirectModeList: [IndirectMode.hemisphere, IndirectMode.sphericalHarmonics, IndirectMode.lightProbe, IndirectMode.lightmap, IndirectMode.directionalLightmap],
	composeSources: (request) => composeMeshShaderSources(request, SKIN_MESH_SHADER, true, true),
});
ShaderLibrary.register(SKIN_MESH_SHADER);

// 옛 겉모습 Lit 셰이더. (ShaderLibrary 의 "vanilla/legacyLit", LegacyLitMaterial 이 쓴다, SkinnedModelRenderer 가 그려 온 화면)
const LEGACY_LIT_SHADER = new Shader({
	name: "vanilla/legacyLit",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster, ShaderPass.depthNormals],
	materialKeywordList: LEGACY_LIT_MATERIAL_KEYWORD_LIST,
	sceneKeywordList: LEGACY_LIT_SCENE_KEYWORD_LIST,
	samplerList: LEGACY_LIT_SAMPLER_LIST,
	indirectModeList: [IndirectMode.hemisphere, IndirectMode.sphericalHarmonics, IndirectMode.lightProbe, IndirectMode.lightmap, IndirectMode.directionalLightmap],
	composeSources: (request) => composeMeshShaderSources(request, LEGACY_LIT_SHADER, true, false, true),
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
