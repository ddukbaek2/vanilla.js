//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { readEnvironmentIndirectGlsl, replaceShaderAnchor } from "./environmentlight.js";
import { JOINT_BLOCK_GLSL, MORPH_WEIGHT_VECTOR_COUNT } from "./jointblock.js";
import { LOCAL_SHADOW_GLSL, SHADOW_PCSS_GLSL } from "./shadowmap.js";
import { composeSkinnedShadowRegionGlsl, registerSkinnedShadowRegion } from "./shadowregion.js";
import { Shader, ShaderLibrary, ShaderPass } from "./shader.js";


//==============================================================================
// 공통 조명 셰이더 조각과 스킨 모형 꼴의 Lit 셰이더.
// - 조명 조각은 셰이딩 모형이 같이 쓰는 꼴이다. 빛 하나(방향광, 점광, 스포트라이트)는 모두 방향, 색, 받는 몫으로 풀고, 간접광은 어느 길(반구, SH, 프로브, 라이트맵)이든 Indirect 로 풀어 모형 함수에 넘긴다.
//   유니티 URP 의 Light, SurfaceData, BRDFData, 고도 light() 의 자리와 같다. 새 간접광 길은 Indirect 를 채우는 쪽만 늘리고 모형 함수는 고치지 않는다.
// - evaluateDirect, evaluateIndirect 는 Lit(메탈릭 러프니스 PBR) 모형이다. GGX 분포, 스미스 가림, 슐릭 프레넬의 반사와 람베르트 확산이다.
// - 조각을 쓰는 셰이더는 둘이다. SkinnedModelRenderer 의 "vanilla/lit"(이 모듈, 유니폼만 쓰는 꼴)와 Renderer3D 메시 꼴의 "vanilla/litMesh"(meshshaders.js, 프레임 블록과 재질 블록을 쓰는 꼴).
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 모프 타깃 GLSL. (버텍스 셰이더 삽입, 실수 텍스처의 위치/노멀 델타를 가중 합산)
// - 텍셀 인덱스 = gl_VertexID, 타깃 블록 = [위치 행들][노멀 행들] 순서.
// - 샘플러는 highp 로 적는다. (정점 셰이더의 sampler2D 기본 정밀도는 lowp 라 읽은 델타가 lowp 로 잡혀 모바일 GPU 에서 뭉개질 수 있다, 툰 TOON_MORPH_GLSL 과 같다)
export const MORPH_GLSL = `
uniform highp sampler2D morphTexture;
uniform int morphTargetCount;
uniform int morphRowsPerTarget;
uniform int morphTextureWidth;
uniform vec4 morphWeights[${MORPH_WEIGHT_VECTOR_COUNT}];

vec3 fetchMorphDelta(int blockRow, int vertexIndex) {
	int texelX = vertexIndex % morphTextureWidth;
	int texelY = blockRow + vertexIndex / morphTextureWidth;
	return texelFetch(morphTexture, ivec2(texelX, texelY), 0).xyz;
}

void applyMorphTargets(inout vec3 position, inout vec3 normal) {
	for (int targetIndex = 0; targetIndex < morphTargetCount; ++targetIndex) {
		float weight = morphWeights[targetIndex >> 2][targetIndex & 3];
		if (abs(weight) < 0.0001) {
			continue;
		}
		int blockRow = targetIndex * 2 * morphRowsPerTarget;
		position += weight * fetchMorphDelta(blockRow, gl_VertexID);
		normal += weight * fetchMorphDelta(blockRow + morphRowsPerTarget, gl_VertexID);
	}
}
`;

// 표면, 빛, 간접광의 꼴. (모든 셰이딩 모형이 같은 꼴을 주고받는다)
// - Surface: 재질과 꼭짓점을 푼 표면. baseColor 와 emission 은 선형, normal 은 노멀 맵을 건 월드 노멀, geometryNormal 은 그 앞의 월드 노멀, viewDirection 은 면에서 카메라 쪽 단위 벡터다.
// - 빛 하나는 구조체가 아니라 셋으로 나른다. lightDirection 은 면에서 빛 쪽 단위 벡터, lightColor 는 감쇠까지 곱한 빛의 세기, lightShadow 는 받는 몫(1 이면 가리지 않음)이다. (구조체는 일부 GPU 가 16 비트로 담는다, surfacefield.js)
// - Indirect: 간접광. diffuse 는 확산으로 받는 빛, specular 는 환경 BRDF 까지 곱한 반사빛(갖춘 길이 없으면 0), visibility 는 받는 몫(모서리 어둠)이다.
export const SURFACE_LIGHT_GLSL = `struct Surface {
	vec3 baseColor;
	float alpha;
	vec3 emission;
	vec3 normal;
	vec3 geometryNormal;
	vec3 localPosition;
	vec3 worldPosition;
	vec3 viewDirection;
	vec2 uv;
	vec2 uv1;
	float metallic;
	float roughness;
	float occlusion;
	vec3 specularTint;
};
struct Indirect {
	vec3 diffuse;
	vec3 specular;
	float visibility;
};
struct Lighting {
	vec3 direct;
	vec3 indirect;
	float shadow;
};
`;

// 노멀 맵의 접선 공간 노멀을 월드로 옮기기. (화면 미분 접선 틀, 접선 어트리뷰트가 없어도 된다)
export const TANGENT_NORMAL_GLSL = `vec3 applyTangentNormal(vec3 geometryNormal, vec3 tangentNormal, vec3 position, vec2 uv) {
	vec3 positionDx = dFdx(position);
	vec3 positionDy = dFdy(position);
	vec2 textureDx = dFdx(uv);
	vec2 textureDy = dFdy(uv);
	vec3 perpendicularX = cross(positionDy, geometryNormal);
	vec3 perpendicularY = cross(geometryNormal, positionDx);
	vec3 tangent = perpendicularX * textureDx.x + perpendicularY * textureDy.x;
	vec3 bitangent = perpendicularX * textureDx.y + perpendicularY * textureDy.y;
	float maxLengthSquared = max(dot(tangent, tangent), dot(bitangent, bitangent));
	if (maxLengthSquared < 1e-16) {
		return geometryNormal;
	}
	float inverseLength = inversesqrt(maxLengthSquared);
	mat3 tangentFrame = mat3(tangent * inverseLength, bitangent * inverseLength, geometryNormal);
	return normalize(tangentFrame * tangentNormal);
}
`;

// Lit 모형. (메탈릭 러프니스 PBR, 쿡-토런스 GGX 반사와 람베르트 확산)
// - 빛의 색은 확산이 baseColor x color x N.L / π 가 되는 꼴이다. (부르는 쪽이 장면 빛의 단위를 이 꼴로 맞춰 넘긴다)
export const LIT_MODEL_GLSL = `const float LIT_PI = 3.14159265;
vec3 evaluateDirectWithCosine(Surface surface, vec3 lightDirection, vec3 lightColor, float lightShadow, float normalDotLight) {
	vec3 halfVector = normalize(surface.viewDirection + lightDirection);
	float normalDotView = max(dot(surface.normal, surface.viewDirection), 0.0001);
	float normalDotHalf = max(dot(surface.normal, halfVector), 0.0);
	float viewDotHalf = max(dot(surface.viewDirection, halfVector), 0.0);
	float distributionAlpha = surface.roughness * surface.roughness;
	float alphaSquared = distributionAlpha * distributionAlpha;
	float distributionDenominator = normalDotHalf * normalDotHalf * (alphaSquared - 1.0) + 1.0;
	float distribution = alphaSquared / (LIT_PI * distributionDenominator * distributionDenominator);
	float geometryK = distributionAlpha * 0.5;
	float geometryTerm = (normalDotLight / (normalDotLight * (1.0 - geometryK) + geometryK)) * (normalDotView / (normalDotView * (1.0 - geometryK) + geometryK));
	vec3 fresnelBase = mix(vec3(0.04) * surface.specularTint, surface.baseColor, surface.metallic);
	vec3 fresnel = fresnelBase + (vec3(1.0) - fresnelBase) * pow(1.0 - viewDotHalf, 5.0);
	vec3 specular = fresnel * (distribution * geometryTerm / max(4.0 * normalDotView * normalDotLight, 0.0001));
	vec3 diffuse = surface.baseColor * (1.0 - surface.metallic) * (vec3(1.0) - fresnel) / LIT_PI;
	return (diffuse + specular) * lightColor * normalDotLight * lightShadow;
}
vec3 evaluateDirect(Surface surface, vec3 lightDirection, vec3 lightColor, float lightShadow) {
	return evaluateDirectWithCosine(surface, lightDirection, lightColor, lightShadow, max(dot(surface.normal, lightDirection), 0.0));
}
vec3 evaluateIndirect(Surface surface, Indirect indirect) {
	return surface.baseColor * indirect.diffuse * indirect.visibility * surface.occlusion + indirect.specular * surface.occlusion;
}
`;

// 추가 빛의 유니폼. (채움 빛, 점광과 스포트라이트, Renderer3D 의 장면 빛 올리기와 같은 이름)
const ADDITIONAL_LIGHT_UNIFORM_GLSL = `#ifdef LIT_FILL_LIGHT
uniform vec3 fillDirection;
uniform vec3 fillColor;
#endif
#ifdef LIT_POINT_LIGHTS
uniform int pointLightCount;
uniform vec4 pointLightPositions[8];
uniform vec3 pointLightColors[8];
uniform vec3 pointLightShapes[8];
uniform vec4 pointLightSpots[8];
uniform vec2 pointLightCones[8];
uniform int pointLightCulledMask;
#ifdef LIT_LOCAL_SHADOW
uniform highp sampler2DShadow localShadowTexture;
#endif
#endif
`;

// 추가 빛 읽기와 더하기. (빛 고리는 여기가 돌고 모형은 evaluateDirectWithCosine 만 준다)
// - 점광의 감쇠(범위 창 x 거리 감쇠)와 스포트라이트의 각 감쇠, 감싸기(wrap), 물체별 빛 목록(pointLightCulledMask)은 툰 몸 셰이더의 점광 고리와 같은 셈이다. (같은 빛이 재질이 달라도 같은 자리까지 닿는다)
// - 점광 그림자는 readLocalShadow(그림자 아틀라스)다. LIT_LOCAL_SHADOW 가 없으면 샘플러까지 빠진다.
const ADDITIONAL_LIGHT_GLSL = `#ifdef LIT_POINT_LIGHTS
void readAdditionalLight(int index, Surface surface, float lightColorScale, out vec3 lightDirection, out vec3 lightColor, out float lightShadow) {
	vec3 toLight = pointLightPositions[index].xyz - surface.worldPosition;
	float lightDistance = length(toLight);
	float lightRange = pointLightPositions[index].w;
	vec3 shape = pointLightShapes[index];
	vec4 spot = pointLightSpots[index];
	lightDirection = toLight / max(lightDistance, 0.0001);
	float falloff = 1.0;
	if (lightRange > 0.0) {
		falloff = clamp(1.0 - pow(lightDistance / lightRange, shape.y), 0.0, 1.0);
		falloff *= falloff;
	}
	if (shape.x > 0.0) {
		falloff /= max(pow(lightDistance, shape.x), 0.01);
	}
	if (spot.w > 0.5) {
		vec2 cone = pointLightCones[index];
		float angular = clamp(dot(spot.xyz, -lightDirection) * cone.x + cone.y, 0.0, 1.0);
		falloff *= angular * angular;
	}
	lightColor = pointLightColors[index] * falloff * lightColorScale;
	lightShadow = 1.0;
#ifdef LIT_LOCAL_SHADOW
	int shadowSlot = int(pointLightShadowSlots[index] + 0.5) - 1;
	if (shadowSlot >= 0) {
		lightShadow = readLocalShadow(shadowSlot, surface.worldPosition, surface.geometryNormal);
	}
#endif
}
#endif
vec3 readAdditionalLighting(Surface surface, float lightColorScale) {
	vec3 lightSum = vec3(0.0);
#ifdef LIT_FILL_LIGHT
	lightSum += evaluateDirect(surface, -normalize(fillDirection), fillColor * lightColorScale, 1.0);
#endif
#ifdef LIT_POINT_LIGHTS
	int pointLightActiveMask = ~pointLightCulledMask & ((1 << pointLightCount) - 1);
	for (int index = 0; index < 8; ++index) {
		if ((pointLightActiveMask >> index) == 0) {
			break;
		}
		if (((pointLightActiveMask >> index) & 1) == 0) {
			continue;
		}
		vec3 lightDirection;
		vec3 lightColor;
		float lightShadow;
		readAdditionalLight(index, surface, lightColorScale, lightDirection, lightColor, lightShadow);
		float wrap = pointLightShapes[index].z;
		float normalDotLight = max((dot(surface.normal, lightDirection) + wrap) / (1.0 + wrap), 0.0);
		lightSum += evaluateDirectWithCosine(surface, lightDirection, lightColor, lightShadow, normalDotLight);
	}
#endif
	return lightSum;
}
`;

/**
 * 추가 빛의 셰이더 조각. (유니폼 선언, 점광 그림자, 빛 읽기와 더하기, 셋 다 LIT_FILL_LIGHT, LIT_POINT_LIGHTS, LIT_LOCAL_SHADOW 정의가 켠다)
 * - 점광 그림자의 칸 자리(localShadowAtlas 같은 이름)는 부르는 셰이더가 먼저 선언한다. (메시 꼴은 프레임 블록, 스킨 모형 꼴은 유니폼)
 * @private
 */
export const ADDITIONAL_LIGHTING_GLSL = `${ADDITIONAL_LIGHT_UNIFORM_GLSL}#if defined(LIT_POINT_LIGHTS) && defined(LIT_LOCAL_SHADOW)
${LOCAL_SHADOW_GLSL}#endif
${ADDITIONAL_LIGHT_GLSL}`;

// 스키닝 버텍스 셰이더. (모프 타깃 → 조인트 4개 가중 혼합, 어트리뷰트 위치는 엔진 표준 꼭짓점 꼴 ATTRIBUTE_LOCATIONS_3D, UV 는 vertexUv 의 xy)
const SKINNED_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 1) in vec3 vertexNormal;
layout(location = 5) in vec4 vertexJoints;
layout(location = 6) in vec4 vertexWeights;
layout(location = 12) in vec4 vertexUv;
uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
uniform mat4 lightViewProjectionMatrix;
${JOINT_BLOCK_GLSL}
out vec3 worldPosition;
out vec3 worldNormal;
out vec2 fragmentTextureCoordinate;
out vec4 lightSpacePosition;
${MORPH_GLSL}
void main() {
	// 노멀 미보유 모델 가드. (비활성 어트리뷰트는 영벡터, 위쪽으로 대체)
	vec3 safeNormal = dot(vertexNormal, vertexNormal) < 0.0001 ? vec3(0.0, 1.0, 0.0) : vertexNormal;
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = safeNormal;
	applyMorphTargets(morphedPosition, morphedNormal);

	mat4 skinMatrix = vertexWeights.x * jointMatrices[int(vertexJoints.x)]
		+ vertexWeights.y * jointMatrices[int(vertexJoints.y)]
		+ vertexWeights.z * jointMatrices[int(vertexJoints.z)]
		+ vertexWeights.w * jointMatrices[int(vertexJoints.w)];
	vec4 skinnedPosition = modelMatrix * skinMatrix * vec4(morphedPosition, 1.0);
	worldPosition = skinnedPosition.xyz;
	worldNormal = normalize(mat3(modelMatrix) * mat3(skinMatrix) * normalize(morphedNormal));
	fragmentTextureCoordinate = vertexUv.xy;
	lightSpacePosition = lightViewProjectionMatrix * skinnedPosition;
	gl_Position = viewProjectionMatrix * skinnedPosition;
}
`;

// 해 그림자 받기. (칸이 하나인 판, 캐릭터 칸이 있는 판이나 그림자 꿰뚫음은 insertSkinnedShadowRegion 이 이 함수를 SKINNED_SHADOW_REGION_FACTOR_GLSL 로 바꾼다)
export const SKINNED_SHADOW_FACTOR_GLSL = `float sampleShadowFactor() {
	vec3 projected = lightSpacePosition.xyz / lightSpacePosition.w;
	projected = projected * 0.5 + 0.5;
	if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z > 1.0) {
		return 1.0;
	}
#if defined(SHADOW_FILTER_PCSS)
	return readPercentageCloserSoftShadow(shadowMapTexture, vec3(projected.xy, projected.z - 0.0018), shadowTexelSize, shadowFilterSettings, gl_FragCoord.xy);
#elif defined(SHADOW_FILTER_HARD)
	return texture(shadowMapTexture, vec3(projected.xy, projected.z - 0.0012));
#else
	float shadowSum = 0.0;
	for (int offsetY = -1; offsetY <= 1; ++offsetY) {
		for (int offsetX = -1; offsetX <= 1; ++offsetX) {
			vec2 tapOffset = vec2(float(offsetX), float(offsetY)) * shadowTexelSize;
			shadowSum += textureLod(shadowMapTexture, vec3(projected.xy + tapOffset, projected.z - 0.0018), 0.0);
		}
	}
	return shadowSum / 9.0;
#endif
}
`;
// 장면 칸의 치우침. (칸을 켜지 않은 판과 같은 상수, 옛 겉모습의 메시 꼴 legacylitshader.js 도 쓴다)
export const SKINNED_SHADOW_BIAS_GLSL = `	// 장면 칸의 치우침은 칸을 켜지 않은 판과 같은 상수다.
#ifdef SHADOW_FILTER_HARD
	float bias = 0.0012;
#else
	float bias = 0.0018;
#endif
`;
const SKINNED_SHADOW_REGION_FACTOR_GLSL = composeSkinnedShadowRegionGlsl("float sampleShadowFactor()", SKINNED_SHADOW_BIAS_GLSL, "readShadowRegion", "");
registerSkinnedShadowRegion(SKINNED_SHADOW_FACTOR_GLSL, SKINNED_SHADOW_REGION_FACTOR_GLSL);

// 스키닝 프래그먼트 셰이더. (metallic-roughness PBR + 장면 빛(LightEnvironment) + 섀도우 맵 + 거리 안개)
// - 노멀 매핑은 화면 공간 미분 기반 코탄젠트 프레임 사용. (탄젠트 어트리뷰트 불필요)
// - FBX 스펙큘러/글로스 경로: useGlossiness=1 이면 러프니스 = 1 - 글로스, 스펙큘러 맵은 F0 변조.
// - 바탕빛은 해 그림자 안에서 0.6 배다. (이 꼴의 셈, 메시 꼴은 그림자와 상관없이 받는다)
// - 채움 빛, 점광, 점광 그림자는 장면 빛에 있을 때만 정의(LIT_FILL_LIGHT, LIT_POINT_LIGHTS, LIT_LOCAL_SHADOW)로 넣는다.
const SKINNED_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec3 worldPosition;
in vec3 worldNormal;
in vec2 fragmentTextureCoordinate;
in vec4 lightSpacePosition;
uniform sampler2D baseColorTexture;
uniform sampler2D normalTexture;
uniform sampler2D metallicRoughnessTexture;
uniform sampler2D glossinessTexture;
uniform sampler2D occlusionTexture;
uniform sampler2D emissiveTexture;
uniform sampler2D specularTexture;
uniform sampler2D opacityTexture;
uniform vec3 baseColorFactor;
uniform float metallicFactor;
uniform float roughnessFactor;
uniform vec3 emissiveFactor;
uniform int useGlossiness;
uniform int useAlphaCutout;
uniform bool isNormalMapTwoChannel;
#ifdef SHADOW_FILTER_PCSS
uniform highp sampler2D shadowMapTexture;
uniform vec4 shadowFilterSettings;
#else
uniform highp sampler2DShadow shadowMapTexture;
#endif
uniform float shadowStrength;
uniform float shadowTexelSize;
uniform vec3 sunDirection;
uniform vec3 sunRadiance;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform vec3 cameraPosition;
uniform vec3 fogColor;
uniform vec2 fogRange;
#ifdef LIT_LOCAL_SHADOW
uniform vec4 localShadowAtlas;
uniform vec4 localShadowPositions[4];
uniform vec4 localShadowForwards[4];
uniform vec4 localShadowUps[4];
uniform float localShadowTiles[4];
uniform float pointLightShadowSlots[8];
#endif
out vec4 outputColor;
#ifdef SHADOW_FILTER_PCSS
${SHADOW_PCSS_GLSL}#endif
${SURFACE_LIGHT_GLSL}${TANGENT_NORMAL_GLSL}${LIT_MODEL_GLSL}${ADDITIONAL_LIGHTING_GLSL}
// 섀도우. (품질 항목 shadowFilter 를 따른다, 기본 3x3 PCF, SHADOW_FILTER_HARD 는 비교 한 번, SHADOW_FILTER_PCSS 는 PCSS)
// - 깊이 치우침 0.0018 은 3x3 PCF 의 것이고, hard 는 거르기 반지름의 비(1 / 1.5)를 곱한 0.0012 다. (툰 렌더러의 거르기 반지름과 같은 셈)
${SKINNED_SHADOW_FACTOR_GLSL}
Surface readSurface() {
	Surface surface;
	surface.baseColor = texture(baseColorTexture, fragmentTextureCoordinate).rgb * baseColorFactor;
	surface.alpha = 1.0;
	surface.metallic = metallicFactor;
	if (useGlossiness == 1) {
		float glossiness = texture(glossinessTexture, fragmentTextureCoordinate).r;
		surface.roughness = clamp(roughnessFactor * (1.0 - glossiness), 0.045, 1.0);
	}
	else {
		vec4 metallicRoughnessSample = texture(metallicRoughnessTexture, fragmentTextureCoordinate);
		surface.roughness = clamp(roughnessFactor * metallicRoughnessSample.g, 0.045, 1.0);
		surface.metallic = metallicFactor * metallicRoughnessSample.b;
	}
	surface.occlusion = texture(occlusionTexture, fragmentTextureCoordinate).r;
	surface.emission = texture(emissiveTexture, fragmentTextureCoordinate).rgb * emissiveFactor;
	surface.specularTint = texture(specularTexture, fragmentTextureCoordinate).rgb;
	surface.localPosition = worldPosition;
	surface.worldPosition = worldPosition;
	surface.uv = fragmentTextureCoordinate;
	surface.uv1 = fragmentTextureCoordinate;
	surface.geometryNormal = normalize(worldNormal);
	surface.viewDirection = normalize(cameraPosition - worldPosition);
	if (dot(surface.geometryNormal, surface.viewDirection) < 0.0) {
		surface.geometryNormal = -surface.geometryNormal;
	}
	vec3 tangentNormal = texture(normalTexture, fragmentTextureCoordinate).xyz * 2.0 - 1.0;
	// 두 채널(BC5) 노멀 맵이면 xy 에서 z 를 되살린다.
	if (isNormalMapTwoChannel) {
		tangentNormal.z = sqrt(max(0.0, 1.0 - dot(tangentNormal.xy, tangentNormal.xy)));
	}
	surface.normal = applyTangentNormal(surface.geometryNormal, tangentNormal, worldPosition, fragmentTextureCoordinate);
	return surface;
}

void main() {
	// 알파 컷아웃. (오파시티 맵 보유 재질, 머리카락/속눈썹의 투명 영역 제거)
	if (useAlphaCutout == 1) {
		float opacity = texture(opacityTexture, fragmentTextureCoordinate).r;
		if (opacity < 0.5) {
			discard;
		}
	}
	Surface surface = readSurface();
	float shadowFactor = 1.0;
	if (shadowStrength > 0.001) {
		shadowFactor = mix(1.0, sampleShadowFactor(), shadowStrength);
	}

	// 해. (sunRadiance 는 장면 빛의 해 색 x π 라 확산이 baseColor x 해 색 x N.L 이 된다)
	vec3 color = evaluateDirect(surface, normalize(sunDirection), sunRadiance, shadowFactor);
#if defined(LIT_FILL_LIGHT) || defined(LIT_POINT_LIGHTS)
	color += readAdditionalLighting(surface, LIT_PI);
#endif

	// 반구 앰비언트 + 이미시브.
	Indirect indirect;
	indirect.diffuse = mix(groundColor, skyColor, surface.normal.y * 0.5 + 0.5);
	indirect.specular = vec3(0.0);
	indirect.visibility = 0.6 + 0.4 * shadowFactor;
	color = color + evaluateIndirect(surface, indirect) + surface.emission;
	float viewDistance = distance(cameraPosition, worldPosition);
	float fogBlend = smoothstep(fogRange.x, fogRange.y, viewDistance);
	color = mix(color, fogColor, fogBlend);
	outputColor = vec4(color, 1.0);
}
`;

// 환경 바탕빛이나 반사를 켠 스킨 모형 꼴의 간접광. (바탕빛은 해 그림자 안에서 0.6 배 그대로, 반사는 줄이지 않는다, 옛 겉모습의 메시 꼴 legacylitshader.js 도 같은 글을 쓴다)
export const SKINNED_INDIRECT_ANCHOR = `	Indirect indirect;
	indirect.diffuse = mix(groundColor, skyColor, surface.normal.y * 0.5 + 0.5);
	indirect.specular = vec3(0.0);
	indirect.visibility = 0.6 + 0.4 * shadowFactor;
`;
export const SKINNED_ENVIRONMENT_INDIRECT_GLSL = `	Indirect indirect = readEnvironmentIndirect(surface, mix(groundColor, skyColor, surface.normal.y * 0.5 + 0.5), 0.6 + 0.4 * shadowFactor, 1.0);
`;
const SKINNED_FUNCTION_ANCHOR = "// 섀도우. (품질 항목 shadowFilter 를 따른다,";

// 라이트맵을 켠 스킨 모형 꼴이 바꾸는 자리. (두 번째 UV 를 꼭짓점 칸 vertexUv 의 zw 에서 넘긴다)
export const SKINNED_LIGHTMAP_INDIRECT_GLSL = `	Indirect indirect = readEnvironmentIndirect(surface, vec3(0.0), 1.0, 1.0);
`;
const SKINNED_UV_INPUT_ANCHOR = "in vec2 fragmentTextureCoordinate;\n";
const SKINNED_SECOND_UV_ANCHOR = "	surface.uv1 = fragmentTextureCoordinate;\n";
const SKINNED_UV_OUTPUT_ANCHOR = "out vec2 fragmentTextureCoordinate;\n";
const SKINNED_UV_WRITE_ANCHOR = "	fragmentTextureCoordinate = vertexUv.xy;\n";

//==============================================================================
// 스킨 모형 꼴의 프래그먼트가 환경을 받을 수 있는지. (엔진 PBR 의 간접광 자리를 그대로 가진 소스, 게임이 바꾼 소스는 받지 않는다)
//==============================================================================
/**
 * @param { string } fragmentShaderSource - 프래그먼트 소스.
 * @returns { boolean } 받을 수 있으면 true.
 * @private
 */
export function isSkinnedEnvironmentSupported(fragmentShaderSource) {
	return fragmentShaderSource.includes(SKINNED_INDIRECT_ANCHOR) && fragmentShaderSource.includes(SKINNED_FUNCTION_ANCHOR);
}

//==============================================================================
// 스킨 모형 꼴의 프래그먼트에 환경 바탕빛과 반사 넣기.
//==============================================================================
/**
 * @param { string } fragmentShaderSource - 프래그먼트 소스. (isSkinnedEnvironmentSupported 가 참인 것)
 * @param { boolean } isHarmonics - 환경의 구면 조화 함수를 바탕빛으로 받을지.
 * @param { boolean } isReflection - 환경 반사를 받을지.
 * @param { object | null } [probeFeatures] - 받을 프로브. (readEnvironmentIndirectGlsl 의 꼴, 없으면 null)
 * @returns { string } 넣은 소스.
 * @private
 */
export function insertSkinnedEnvironment(fragmentShaderSource, isHarmonics, isReflection, probeFeatures = null) {
	if (probeFeatures !== null && probeFeatures.isLightmap === true) {
		// 라이트맵: 두 번째 UV 를 받고, 구운 빛은 가림을 이미 담아 해 그림자로 줄이지 않는다.
		let lightmapSource = replaceShaderAnchor(fragmentShaderSource, SKINNED_INDIRECT_ANCHOR, SKINNED_LIGHTMAP_INDIRECT_GLSL);
		lightmapSource = replaceShaderAnchor(lightmapSource, SKINNED_UV_INPUT_ANCHOR, `${SKINNED_UV_INPUT_ANCHOR}in vec2 lightmapTextureCoordinate;\n`);
		lightmapSource = replaceShaderAnchor(lightmapSource, SKINNED_SECOND_UV_ANCHOR, "	surface.uv1 = lightmapTextureCoordinate;\n");
		return replaceShaderAnchor(lightmapSource, SKINNED_FUNCTION_ANCHOR, readEnvironmentIndirectGlsl(isHarmonics, isReflection, probeFeatures) + SKINNED_FUNCTION_ANCHOR);
	}
	const source = replaceShaderAnchor(fragmentShaderSource, SKINNED_INDIRECT_ANCHOR, SKINNED_ENVIRONMENT_INDIRECT_GLSL);
	return replaceShaderAnchor(source, SKINNED_FUNCTION_ANCHOR, readEnvironmentIndirectGlsl(isHarmonics, isReflection, probeFeatures) + SKINNED_FUNCTION_ANCHOR);
}

//==============================================================================
// 스킨 모형 꼴의 두 소스가 라이트맵을 받을 수 있는지. (엔진 정점 셰이더의 UV 자리를 그대로 가진 소스, 게임이 바꾼 정점 셰이더는 받지 않는다)
//==============================================================================
/**
 * @param { string } vertexShaderSource - 정점 소스.
 * @param { string } fragmentShaderSource - 프래그먼트 소스.
 * @returns { boolean } 받을 수 있으면 true.
 * @private
 */
export function isSkinnedLightmapSupported(vertexShaderSource, fragmentShaderSource) {
	return isSkinnedEnvironmentSupported(fragmentShaderSource) && fragmentShaderSource.includes(SKINNED_UV_INPUT_ANCHOR) && fragmentShaderSource.includes(SKINNED_SECOND_UV_ANCHOR) && vertexShaderSource.includes(SKINNED_UV_OUTPUT_ANCHOR) && vertexShaderSource.includes(SKINNED_UV_WRITE_ANCHOR);
}

//==============================================================================
// 스킨 모형 꼴의 정점 셰이더에 두 번째 UV 넣기. (라이트맵을 받는 변형, isSkinnedLightmapSupported 가 참인 소스)
//==============================================================================
/**
 * @param { string } vertexShaderSource - 정점 소스.
 * @returns { string } 넣은 소스.
 * @private
 */
export function insertSkinnedLightmapUv(vertexShaderSource) {
	const source = replaceShaderAnchor(vertexShaderSource, SKINNED_UV_OUTPUT_ANCHOR, `${SKINNED_UV_OUTPUT_ANCHOR}out vec2 lightmapTextureCoordinate;\n`);
	return replaceShaderAnchor(source, SKINNED_UV_WRITE_ANCHOR, `${SKINNED_UV_WRITE_ANCHOR}	lightmapTextureCoordinate = vertexUv.zw;\n`);
}

// 깊이 전용 스키닝 버텍스 셰이더. (섀도우 맵 캐스팅, 모프 타깃 포함, 엔진 표준 꼭짓점 꼴)
const SKINNED_DEPTH_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 5) in vec4 vertexJoints;
layout(location = 6) in vec4 vertexWeights;
uniform mat4 modelMatrix;
uniform mat4 lightViewProjectionMatrix;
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
	gl_Position = lightViewProjectionMatrix * modelMatrix * skinMatrix * vec4(morphedPosition, 1.0);
}
`;

// 깊이 전용 프래그먼트 셰이더.
const SKINNED_DEPTH_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
void main() {
}
`;


//==============================================================================
// PBR 셰이더의 패스 하나 소스 짓기. (LIT_SHADER 의 소스 짓기, 키워드 없음, 해 그림자 거르기와 추가 빛 변형은 렌더러가 정의를 끼운다)
//==============================================================================
/**
 * @param { object } request - Shader.readProgramSources 가 푼 요청.
 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (모르는 패스면 null, 어트리뷰트 자리는 소스의 layout 이 정한다)
 */
function composeLitShaderSources(request) {
	switch (request.pass) {
		case ShaderPass.forward: {
			return { vertexShader: SKINNED_VERTEXSHADER_SOURCE.trim(), fragmentShader: SKINNED_FRAGMENTSHADER_SOURCE.trim(), attributeLocationTable: null };
		}
		case ShaderPass.shadowCaster: {
			return { vertexShader: SKINNED_DEPTH_VERTEXSHADER_SOURCE.trim(), fragmentShader: SKINNED_DEPTH_FRAGMENTSHADER_SOURCE.trim(), attributeLocationTable: null };
		}
		default: {
			return null;
		}
	}
}

// PBR 셰이더. (ShaderLibrary 의 "vanilla/lit", 스키닝과 모프를 받는 메탈릭 러프니스 몸과 그림자 깊이, 키워드 없음)
// - SkinnedModelRenderer 가 이 셰이더의 소스로 그린다. 조명 셈은 메시 꼴 "vanilla/litMesh" 와 같은 조각(LIT_MODEL_GLSL)이다.
export const LIT_SHADER = new Shader({
	name: "vanilla/lit",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster],
	composeSources: composeLitShaderSources,
});
ShaderLibrary.register(LIT_SHADER);
