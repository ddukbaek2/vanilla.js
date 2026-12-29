//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { JOINT_BLOCK_GLSL } from "./jointblock.js";
import { MORPH_GLSL } from "./litshader.js";
import { Shader, ShaderLibrary, ShaderPass } from "./shader.js";
import { SHADOW_PCSS_GLSL } from "./shadowmap.js";
import { composeSkinnedShadowRegionGlsl, registerSkinnedShadowRegion } from "./shadowregion.js";


//==============================================================================
// 사람 피부 셰이딩 모형의 셰이더 조각과 스킨 모형 꼴의 피부 셰이더.
// - 부위(피부, 눈, 머리카락, 차폐, 유체, 얼굴 털)는 재질 키워드다. 켠 부위의 셈만 프로그램에 들어간다. (유니티 shader_feature 꼴, 아무것도 켜지 않으면 피부)
// - SKIN_SURFACE_GLSL 이 부위마다의 셈이다. 표면 읽기(readSkinSurface), 빛 하나 더하기(addSkinLight), 간접광 더하기(addSkinIndirect) 셋을 내고, 어느 빛을 도는지와 텍스처와 값을 어디서 읽는지는 쓰는 꼴이 정한다.
// - 조각을 쓰는 셰이더는 둘이다. HumanSkinRenderer 의 "vanilla/skin"(이 모듈, 유니폼만 쓰고 방향광 셋과 절차 스튜디오 반사를 받아 판 넷에 나눠 낸다)과
//   SkinMaterial 의 메시 꼴 "vanilla/skinMesh"(meshshaders.js, 프레임 블록과 재질 블록을 쓰고 장면 빛, 그림자, 환경, 프로브를 받는다).
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 셰이딩 모드. (머티리얼마다 setMaterialShading 으로 지정, 같은 셰이더 안에서 분기)
export const SKIN_SHADING_SKIN = 0;
export const SKIN_SHADING_EYE = 1; // 눈. (각막 굴절, 홍채, 공막)
export const SKIN_SHADING_HAIR = 2; // 머리카락. (이방성 하이라이트, 컷아웃과 프린지 블렌드, 흔들림)
export const SKIN_SHADING_OCCLUSION = 3; // 눈꺼풀 차폐 메시. (블렌드 패스, 조도만 어둡게)
export const SKIN_SHADING_FLUID = 4; // 눈물선, 침 같은 유체. (블렌드 패스, 스펙큘러만 얹는다)
export const SKIN_SHADING_FACIALHAIR = 5; // 눈썹, 수염 같은 얼굴 털. (머리카락 셰이딩, 흔들림 없음)

// 추가 텍스처 유닛. (머티리얼 기본 슬롯 0 / 2~8 과 섀도우 1, 모프 15 를 피한 9~14)
// - 피부: 9 높이 디테일, 10 마이크로(노멀 rgb + 캐비티 a), 11 주름 마스크 아틀라스(4x4), 12 주름 노멀 아틀라스(2x2), 13 주름 색 아틀라스(2x2)
// - 눈: 12 홍채 노멀, 13 홍채 색 / 머리카락: 12 카드 탄젠트(rgb) + 가닥 좌표(a)
export const SKIN_TEXTURE_UNIT_DETAILHEIGHT = 9;
export const SKIN_TEXTURE_UNIT_MICRO = 10; // 유니폼 microTexture 의 유닛. (마이크로 노멀 rgb + 캐비티 a, 타일링)
export const SKIN_TEXTURE_UNIT_MASKATLAS = 11; // 유니폼 maskAtlasTexture 의 유닛. (주름 마스크 아틀라스 4x4)
export const SKIN_TEXTURE_UNIT_LAYERNORMAL = 12; // 유니폼 layerNormalTexture 의 유닛. (피부는 주름 노멀 아틀라스 2x2, 눈은 홍채 노멀, 머리카락은 카드 탄젠트 rgb + 가닥 좌표 a)
export const SKIN_TEXTURE_UNIT_LAYERCOLOR = 13; // 유니폼 layerColorTexture 의 유닛. (피부는 주름 색 아틀라스 2x2, 눈은 홍채 색)
export const SKIN_TEXTURE_UNIT_AUXILIARY = 14; // 유니폼 auxiliaryTexture 의 유닛. (셰이더에 선언만 있고 읽는 곳은 없다)

// 주름 마스크 채널 수. (4x4 아틀라스 x RGBA, 채널마다 주름 맵 1 / 2 / 3 기여 가중치 vec3)
export const WRINKLE_CHANNEL_COUNT = 64;

// 재질 키워드 → 정의 이름. (부위와 머리카락의 옅은 가장자리, 두 피부 셰이더가 같이 쓴다, 적었을 때만 켠다)
export const SKIN_SHADING_KEYWORD_DEFINE_TABLE = System.Object.freeze({
	skinEye: "SKIN_EYE",
	skinHair: "SKIN_HAIR",
	skinOcclusion: "SKIN_OCCLUSION",
	skinFluid: "SKIN_FLUID",
	skinFacialHair: "SKIN_FACIAL_HAIR",
	skinFringe: "SKIN_FRINGE",
});

// 부위 번호 → 재질 키워드. (피부는 켤 키워드가 없다)
const SKIN_SHADING_KEYWORD_LIST = System.Object.freeze([null, "skinEye", "skinHair", "skinOcclusion", "skinFluid", "skinFacialHair"]);

// 섀도우 포아송 표본 최대치. (회전 노이즈로 흩어 부드러운 반영, 실제 표본 수는 shadowSampleCount 유니폼)
export const SKIN_SHADOW_SAMPLE_COUNT = 24;

// 해 그림자 받기. (칸이 하나인 판, 캐릭터 칸이 있는 판이나 그림자 꿰뚫음은 insertSkinnedShadowRegion 이 이 함수를 SKIN_SHADOW_REGION_FACTOR_GLSL 로 바꾼다)
const SKIN_SHADOW_FACTOR_GLSL = `float sampleShadowFactor(float normalDotLight) {
	vec3 projected = lightSpacePosition.xyz / lightSpacePosition.w;
	projected = projected * 0.5 + 0.5;
	if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z > 1.0) {
		return 1.0;
	}
	float bias = 0.0012 + 0.0035 * (1.0 - normalDotLight);
#if defined(SHADOW_FILTER_PCSS)
	return readPercentageCloserSoftShadow(shadowMapTexture, vec3(projected.xy, projected.z - bias), shadowTexelSize, shadowFilterSettings, gl_FragCoord.xy);
#elif defined(SHADOW_FILTER_HARD)
	return texture(shadowMapTexture, vec3(projected.xy, projected.z - bias * (1.0 / 1.5)));
#else
	float angle = interleavedGradientNoise(gl_FragCoord.xy) * 2.0 * PI;
	float cosine = cos(angle);
	float sine = sin(angle);
	mat2 rotation = mat2(cosine, sine, -sine, cosine);
	float radius = shadowTexelSize * shadowSoftness;
	float shadowSum = 0.0;
	for (int sampleIndex = 0; sampleIndex < ${SKIN_SHADOW_SAMPLE_COUNT}; ++sampleIndex) {
		if (sampleIndex >= shadowSampleCount) {
			break;
		}
		vec2 tapOffset = rotation * POISSON_DISK[sampleIndex] * radius;
		shadowSum += textureLod(shadowMapTexture, vec3(projected.xy + tapOffset, projected.z - bias), 0.0);
	}
	return shadowSum / float(max(shadowSampleCount, 1));
#endif
}
`;
// - 두 칸 모두 회전 포아송 PCF 다. (SHADOW_FILTER_HARD 와 SHADOW_FILTER_PCSS 는 메시 꼴과 같은 readShadowRegion, 그림자 꿰뚫음은 표본마다 날 깊이 하나로 셈한다)
const SKIN_SHADOW_REGION_FACTOR_GLSL = composeSkinnedShadowRegionGlsl("float sampleShadowFactor(float normalDotLight)", `	// 장면 칸의 치우침은 칸을 켜지 않은 판과 같은 셈이다.
	float bias = 0.0012 + 0.0035 * (1.0 - normalDotLight);
#ifdef SHADOW_FILTER_HARD
	bias *= 1.0 / 1.5;
#endif
`, "readSkinShadowRegion", `float readSkinShadowRegion(vec4 regionPosition, vec4 region, float texelSize, vec4 filterSettings, float receiverDepth, float extinctionScale) {
#if defined(SHADOW_FILTER_PCSS) || defined(SHADOW_FILTER_HARD)
	return readShadowRegion(regionPosition, region, texelSize, filterSettings, receiverDepth, extinctionScale);
#else
	vec3 projected = regionPosition.xyz / regionPosition.w * 0.5 + 0.5;
	if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z > 1.0) {
		return 1.0;
	}
	float angle = interleavedGradientNoise(gl_FragCoord.xy) * 2.0 * PI;
	float cosine = cos(angle);
	float sine = sin(angle);
	mat2 rotation = mat2(cosine, sine, -sine, cosine);
	float radius = texelSize * shadowSoftness;
	float shadowSum = 0.0;
	for (int sampleIndex = 0; sampleIndex < ${SKIN_SHADOW_SAMPLE_COUNT}; ++sampleIndex) {
		if (sampleIndex >= shadowSampleCount) {
			break;
		}
		vec2 coordinate = readShadowRegionCoordinate(projected.xy + rotation * POISSON_DISK[sampleIndex] * radius, region, texelSize);
#ifdef TOON_SHADOW_EXTINCTION
		shadowSum += readShadowDepthLight(textureLod(shadowMapTexture, coordinate, 0.0).r, projected.z, receiverDepth, extinctionScale);
#else
		shadowSum += textureLod(shadowMapTexture, vec3(coordinate, projected.z), 0.0);
#endif
	}
	return shadowSum / float(max(shadowSampleCount, 1));
#endif
}
`);
registerSkinnedShadowRegion(SKIN_SHADOW_FACTOR_GLSL, SKIN_SHADOW_REGION_FACTOR_GLSL);

// 머리카락 흔들림의 옮김. (가닥 끝일수록 크게, 낮은 주파수 여러 겹, phaseTime 은 시간 x 주파수)
export const SKIN_HAIR_SWAY_GLSL = `vec3 readHairSwayOffset(vec3 position, float strandCoordinate, float amplitude, float phaseTime) {
	float tip = strandCoordinate * strandCoordinate;
	float phase = position.x * 7.0 + position.y * 5.0 + phaseTime;
	vec3 offset = vec3(sin(phase) * 0.6 + sin(phase * 2.3 + 1.7) * 0.25, -abs(sin(phase * 0.7 + 0.4)) * 0.12, cos(phase * 1.3) * 0.35);
	return offset * amplitude * tip;
}
`;

// 부위마다의 표면과 빛 셈. (두 피부 셰이더가 같은 글을 쓴다)
// - 쓰는 꼴이 먼저 정의할 것: 텍스처 읽기 함수(readSkinBaseColorTexel, readSkinNormalMap, readSkinSpecularMap, readSkinRoughnessMap, readSkinOcclusionMap, readSkinDetailHeight, readSkinDetailHeightAverage, readSkinMicro, readSkinLayerNormal, readSkinLayerColor),
//   색 풀기(decodeSkinBaseColor, decodeSkinLayerColor), 바탕색 인자(readSkinTint), 주름을 읽을지(isSkinWrinkled)와 값 이름(normalStrength, detailStrength, detailTexelSize, cavityStrength, roughnessRange, roughnessFactor, specularStrength, sheenStrength,
//   microTiling, microStrength, wrinkleTileMask, wrinkleChannelWeights, wrinkleNormalStrength, wrinkleColorStrength, eyeIrisRadius, eyePupilRadius, eyeIrisDepth, eyeClosure, hairSpecularShift, hairSpecularPower, hairSpecularIntensity).
// - 빛의 색은 확산이 바탕색 x 색 x N.L 이 되는 꼴이다. (반사는 색 x π 를 받는다)
// - 피부: 노멀 맵 + 표정 주름 맵(마스크 아틀라스 가중 혼합) + 타일링 마이크로 노멀 / 캐비티 + 높이 미분 디테일, 이중 로브 GGX, 잔털.
// - 눈: 각막 굴절 시차로 홍채를 샘플링, 홍채 노멀 / 림버스 / 동공, 각막 유리 하이라이트 + 환경 반사, 공막 정맥 노멀. (기본 색 = 공막, 홍채 노멀과 색은 층 텍스처, 노멀 맵 = 공막 정맥, UV 중심이 동공)
// - 머리카락과 얼굴 털: 카드 탄젠트 텍스처(rgb 탄젠트, a 가닥 좌표)로 Kajiya-Kay 이중 로브 이방성 하이라이트, 뿌리 차폐, 투과 역광. (얼굴 털은 흔들림만 없다)
// - 차폐와 유체: 섞는 패스 전용. 차폐는 셈할 빛이 없고, 유체(눈물선, 침)는 반사만 낸다.
export const SKIN_SURFACE_GLSL = `#if defined(SKIN_HAIR) || defined(SKIN_FACIAL_HAIR)
#define SKIN_HAIR_MODEL
#endif
const float SKIN_PI = 3.14159265;

// 반사가 읽는 네 벡터는 구조체 밖에 둔다. (일부 GPU 는 구조체를 16 비트로 담아 매끈한 눈과 머리카락의 하이라이트에 알갱이가 낀다, surfacefield.js)
vec3 skinNormal;
vec3 skinGeometryNormal;
vec3 skinViewDirection;
vec3 skinStrandTangent;
struct SkinSurface {
	vec3 albedo;
	vec3 diffuseNormal;
	float normalDotView;
	float roughness;
	float fresnelBase;
	float occlusion;
	float cavity;
	float coverage;
	float rootShade;
	float irisMask;
	float irisDepthShade;
};
struct SkinLighting {
	vec3 irradiance;
	vec3 specular;
};

// 화면 공간 미분 코탄젠트 프레임. (탄젠트 어트리뷰트 불필요)
mat3 computeSkinTangentFrame(vec3 geometryNormal, vec3 position, vec2 textureCoordinate) {
	vec3 positionDx = dFdx(position);
	vec3 positionDy = dFdy(position);
	vec2 textureDx = dFdx(textureCoordinate);
	vec2 textureDy = dFdy(textureCoordinate);
	vec3 perpendicularX = cross(positionDy, geometryNormal);
	vec3 perpendicularY = cross(geometryNormal, positionDx);
	vec3 tangent = perpendicularX * textureDx.x + perpendicularY * textureDy.x;
	vec3 bitangent = perpendicularX * textureDx.y + perpendicularY * textureDy.y;
	float maxLengthSquared = max(dot(tangent, tangent), dot(bitangent, bitangent));
	if (maxLengthSquared < 1e-16) {
		return mat3(vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), geometryNormal);
	}
	float inverseLength = inversesqrt(maxLengthSquared);
	return mat3(tangent * inverseLength, bitangent * inverseLength, geometryNormal);
}

// GGX 스펙큘러 로브. (분포 x 가시성, 프레넬 제외)
float skinSpecularLobe(float normalDotHalf, float normalDotLight, float normalDotView, float roughness) {
	float alpha = roughness * roughness;
	float alphaSquared = alpha * alpha;
	float distributionDenominator = normalDotHalf * normalDotHalf * (alphaSquared - 1.0) + 1.0;
	float distribution = alphaSquared / (SKIN_PI * distributionDenominator * distributionDenominator);
	float geometryK = alpha * 0.5;
	float visibilityLight = normalDotLight / (normalDotLight * (1.0 - geometryK) + geometryK);
	float visibilityView = normalDotView / (normalDotView * (1.0 - geometryK) + geometryK);
	return distribution * visibilityLight * visibilityView / max(4.0 * normalDotLight * normalDotView, 0.0001);
}

// 부위가 쓰지 않는 칸까지 채운 표면.
SkinSurface createSkinSurface(vec3 geometryNormal, vec3 viewDirection) {
	SkinSurface skin;
	skin.albedo = vec3(0.0);
	skinNormal = geometryNormal;
	skin.diffuseNormal = geometryNormal;
	skinGeometryNormal = geometryNormal;
	skinViewDirection = viewDirection;
	skinStrandTangent = vec3(0.0, 1.0, 0.0);
	skin.normalDotView = 1.0;
	skin.roughness = 1.0;
	skin.fresnelBase = 0.0;
	skin.occlusion = 1.0;
	skin.cavity = 1.0;
	skin.coverage = 1.0;
	skin.rootShade = 1.0;
	skin.irisMask = 0.0;
	skin.irisDepthShade = 1.0;
	return skin;
}

#if defined(SKIN_EYE)
SkinSurface readSkinSurface(vec2 textureCoordinate, vec3 geometryNormal, vec3 viewDirection, mat3 tangentFrame) {
	SkinSurface skin = createSkinSurface(geometryNormal, viewDirection);
	vec2 centered = textureCoordinate - vec2(0.5);
	float radial = length(centered);
	float corneaMask = 1.0 - smoothstep(eyeIrisRadius * 0.95, eyeIrisRadius * 1.25, radial);

	// 각막 굴절 시차. (굴절된 시선을 탄젠트 공간으로 내려 홍채 평면 깊이만큼 UV 를 민다)
	vec3 refracted = refract(-viewDirection, geometryNormal, 1.0 / 1.376);
	vec3 refractedTangent = transpose(tangentFrame) * refracted;
	vec2 parallax = refractedTangent.xy / max(-refractedTangent.z, 0.25) * eyeIrisDepth * corneaMask;
	vec2 irisCoordinate = textureCoordinate + parallax;
	vec2 irisCentered = irisCoordinate - vec2(0.5);
	float irisRadial = length(irisCentered);
	vec2 irisTextureCoordinate = irisCentered / (eyeIrisRadius * 2.0) + vec2(0.5);
	vec4 irisSample = readSkinLayerColor(irisTextureCoordinate);
	vec3 irisColor = decodeSkinLayerColor(irisSample.rgb);
	float irisMask = (1.0 - smoothstep(eyeIrisRadius * 0.97, eyeIrisRadius * 1.03, irisRadial)) * corneaMask;
	float limbus = smoothstep(eyeIrisRadius * 0.72, eyeIrisRadius * 1.0, irisRadial);
	irisColor *= mix(1.0, 0.25, limbus);
	float pupil = 1.0 - smoothstep(eyePupilRadius * 0.8, eyePupilRadius * 1.15, irisRadial);
	irisColor = mix(irisColor, vec3(0.002), pupil);

	vec3 scleraColor = decodeSkinBaseColor(readSkinBaseColorTexel(textureCoordinate).rgb);
	skin.albedo = mix(scleraColor, irisColor, irisMask);

	// 노멀. (공막 정맥 + 홍채 요철, 각막 하이라이트는 매끈한 기하 노멀)
	vec3 scleraNormal = readSkinNormalMap(textureCoordinate);
	scleraNormal.xy *= 0.5 * (1.0 - corneaMask);
	vec3 irisNormal = readSkinLayerNormal(irisTextureCoordinate).xyz * 2.0 - 1.0;
	vec3 diffuseTangentNormal = normalize(vec3(scleraNormal.xy + irisNormal.xy * irisMask * 0.8, 1.0));
	skin.diffuseNormal = normalize(tangentFrame * diffuseTangentNormal);
	skinNormal = normalize(mix(normalize(tangentFrame * normalize(vec3(scleraNormal.xy, 1.0))), geometryNormal, corneaMask));

	// 홍채 안쪽 자기 차폐. (림버스 쪽 어둡고 동공 쪽으로 파여 있는 느낌)
	skin.irisMask = irisMask;
	skin.irisDepthShade = mix(1.0, 0.65 + 0.35 * (1.0 - limbus), irisMask);
	skin.normalDotView = max(dot(skinNormal, viewDirection), 0.0001);
	skin.fresnelBase = 0.025;
	skin.roughness = mix(0.16, 0.035, corneaMask);
	return skin;
}
#elif defined(SKIN_HAIR_MODEL)
SkinSurface readSkinSurface(vec2 textureCoordinate, vec3 geometryNormal, vec3 viewDirection, mat3 tangentFrame) {
	SkinSurface skin = createSkinSurface(geometryNormal, viewDirection);
	vec4 baseColorSample = readSkinBaseColorTexel(textureCoordinate);
	vec4 tangentSample = readSkinLayerNormal(textureCoordinate);
	skin.coverage = baseColorSample.a;
	vec3 albedo = decodeSkinBaseColor(baseColorSample.rgb) * readSkinTint();
	vec3 cardTangent = tangentSample.xyz * 2.0 - 1.0;
	skinStrandTangent = normalize(tangentFrame * cardTangent);

	// 뿌리 차폐. (두피 쪽 가닥은 겹쳐서 어둡다)
	skin.rootShade = mix(1.0 - hairRootShade, 1.0, smoothstep(0.0, 0.6, tangentSample.a));
	skin.albedo = albedo * skin.rootShade;
	return skin;
}
#elif defined(SKIN_OCCLUSION) || defined(SKIN_FLUID)
SkinSurface readSkinSurface(vec2 textureCoordinate, vec3 geometryNormal, vec3 viewDirection, mat3 tangentFrame) {
	SkinSurface skin = createSkinSurface(geometryNormal, viewDirection);
	skin.coverage = readSkinBaseColorTexel(textureCoordinate).a;
	skin.normalDotView = max(dot(geometryNormal, viewDirection), 0.0001);
	skin.fresnelBase = 0.02;
	skin.roughness = 0.08;
	return skin;
}
#else
// UDN 노멀 합성. (탄젠트 공간 xy 누적)
vec3 blendTangentNormal(vec3 baseNormal, vec2 detailXy) {
	return normalize(vec3(baseNormal.xy + detailXy, baseNormal.z));
}

#ifdef SKIN_WRINKLE
// 주름 맵 가중치. (마스크 아틀라스 4x4 타일 x RGBA 채널 → 주름 맵 1 / 2 / 3 기여 합, 가중치가 있는 타일만 샘플)
vec3 wrinkleWeights(vec2 textureCoordinate) {
	vec3 weights = vec3(0.0);
	for (int tileIndex = 0; tileIndex < 16; ++tileIndex) {
		if ((wrinkleTileMask & (1 << tileIndex)) == 0) {
			continue;
		}
		vec2 tileOffset = vec2(float(tileIndex % 4), float(tileIndex / 4)) * 0.25;
		vec4 mask = texture(maskAtlasTexture, textureCoordinate * 0.25 + tileOffset);
		weights += mask.r * wrinkleChannelWeights[tileIndex * 4];
		weights += mask.g * wrinkleChannelWeights[tileIndex * 4 + 1];
		weights += mask.b * wrinkleChannelWeights[tileIndex * 4 + 2];
		weights += mask.a * wrinkleChannelWeights[tileIndex * 4 + 3];
	}
	return clamp(weights, 0.0, 1.0);
}

// 2x2 아틀라스 타일 좌표. (0 좌하, 1 우하, 2 좌상)
vec2 layerTileCoordinate(vec2 textureCoordinate, int tileIndex) {
	return textureCoordinate * 0.5 + vec2(float(tileIndex % 2), float(tileIndex / 2)) * 0.5;
}
#endif

SkinSurface readSkinSurface(vec2 textureCoordinate, vec3 geometryNormal, vec3 viewDirection, mat3 tangentFrame) {
	SkinSurface skin = createSkinSurface(geometryNormal, viewDirection);
	vec4 baseColorSample = readSkinBaseColorTexel(textureCoordinate);
	skin.coverage = baseColorSample.a;
	vec3 albedo = decodeSkinBaseColor(baseColorSample.rgb);
	float specularMap = readSkinSpecularMap(textureCoordinate);
	float roughnessMap = readSkinRoughnessMap(textureCoordinate);
	skin.occlusion = readSkinOcclusionMap(textureCoordinate);
	vec3 tangentNormal = readSkinNormalMap(textureCoordinate);
	tangentNormal.xy *= normalStrength;
	tangentNormal = normalize(tangentNormal);

	// 표정 주름. (마스크 가중치만큼 주름 노멀을 UDN 합성하고 주름 색으로 알베도를 당긴다, 활성 타일이 없으면 통째로 건너뛴다)
#ifdef SKIN_WRINKLE
	if (isSkinWrinkled()) {
		vec3 weights = wrinkleWeights(textureCoordinate);
		for (int layerIndex = 0; layerIndex < 3; ++layerIndex) {
			float weight = weights[layerIndex];
			if (weight < 0.002) {
				continue;
			}
			vec2 tileCoordinate = layerTileCoordinate(textureCoordinate, layerIndex);
			vec3 wrinkleNormal = texture(layerNormalTexture, tileCoordinate).xyz * 2.0 - 1.0;
			tangentNormal = blendTangentNormal(tangentNormal, wrinkleNormal.xy * weight * wrinkleNormalStrength);
			// 주름 색 맵은 중간 회색(0.5) 기준의 오버레이, 가중치만큼 밝기 / 색 변화를 곱하되 (눈꺼풀이 파랗게 뜨지 않도록) 폭을 제한한다
			vec3 wrinkleColor = texture(layerColorTexture, tileCoordinate).rgb;
			albedo *= clamp(vec3(1.0) + (wrinkleColor - vec3(0.5)) * 2.0 * weight * wrinkleColorStrength, vec3(0.7), vec3(1.3));
		}
	}
#endif

	// 마이크로 노멀 / 캐비티. (타일링, 모공 사이 미세 요철)
	vec4 micro = readSkinMicro(textureCoordinate * microTiling);
	vec2 microNormalXy = (micro.xy * 2.0 - 1.0) * microStrength;
	float microCavity = mix(1.0, micro.a, microStrength * 0.6);

	// 높이 맵 미분 디테일. (모공 캐비티 높이)
	float heightLeft = readSkinDetailHeight(textureCoordinate - vec2(detailTexelSize, 0.0));
	float heightRight = readSkinDetailHeight(textureCoordinate + vec2(detailTexelSize, 0.0));
	float heightDown = readSkinDetailHeight(textureCoordinate - vec2(0.0, detailTexelSize));
	float heightUp = readSkinDetailHeight(textureCoordinate + vec2(0.0, detailTexelSize));
	vec2 heightGradient = vec2(heightRight - heightLeft, heightUp - heightDown);
	vec3 combinedTangentNormal = blendTangentNormal(tangentNormal, -heightGradient * detailStrength + microNormalXy);
	skinNormal = normalize(tangentFrame * combinedTangentNormal);
	skin.diffuseNormal = normalize(mix(geometryNormal, normalize(tangentFrame * tangentNormal), 0.75));

	// 캐비티. (높이 - 저역 높이, 모공 / 주름 골 차폐)
	float heightCenter = readSkinDetailHeight(textureCoordinate);
	float heightAverage = readSkinDetailHeightAverage(textureCoordinate);
	skin.cavity = clamp(1.0 + (heightCenter - heightAverage) * cavityStrength, 0.2, 1.0) * microCavity;

	// 러프니스 / 피부 F0. (골은 거칠고 스펙큘러 맵이 밝은 부위(입술 / 콧등)는 매끈)
	float roughness = mix(roughnessRange.y, roughnessRange.x, specularMap) * roughnessMap * roughnessFactor;
	skin.roughness = clamp(roughness * mix(1.25, 0.9, skin.cavity), 0.28, 1.0);
	skin.fresnelBase = 0.028 * specularStrength * mix(0.7, 1.2, specularMap);
	skin.normalDotView = max(dot(skinNormal, viewDirection), 0.0001);
	skin.albedo = albedo;
	return skin;
}
#endif

// 빛 하나 더하기. (확산은 조도에, 반사는 스펙큘러에, lightShadow 는 받는 몫)
void addSkinLight(inout SkinLighting lighting, SkinSurface skin, vec3 lightDirection, vec3 lightColor, float lightShadow) {
#if defined(SKIN_HAIR_MODEL)
	// 확산. (Kajiya 가닥 확산과 감싼 램버트를 섞어 카드 티가 덜 나게)
	float tangentDotLight = dot(skinStrandTangent, lightDirection);
	float strandDiffuse = sqrt(max(1.0 - tangentDotLight * tangentDotLight, 0.0));
	float wrappedDiffuse = max(dot(skinGeometryNormal, lightDirection) * 0.5 + 0.5, 0.0);
	lighting.irradiance += lightColor * mix(strandDiffuse, wrappedDiffuse, 0.55) * 0.55 * lightShadow;

	// 이방성 하이라이트. (뿌리 쪽으로 민 백색 1차 로브 + 끝 쪽으로 민 색 2차 로브)
	vec3 halfVector = normalize(skinViewDirection + lightDirection);
	vec3 shiftedPrimary = normalize(skinStrandTangent + skinGeometryNormal * hairSpecularShift.x);
	vec3 shiftedSecondary = normalize(skinStrandTangent + skinGeometryNormal * hairSpecularShift.y);
	float tangentDotHalfPrimary = dot(shiftedPrimary, halfVector);
	float tangentDotHalfSecondary = dot(shiftedSecondary, halfVector);
	float lobePrimary = pow(sqrt(max(1.0 - tangentDotHalfPrimary * tangentDotHalfPrimary, 0.0)), hairSpecularPower.x);
	float lobeSecondary = pow(sqrt(max(1.0 - tangentDotHalfSecondary * tangentDotHalfSecondary, 0.0)), hairSpecularPower.y);
	float lightWrap = smoothstep(-0.35, 0.35, dot(skinGeometryNormal, lightDirection));
	lighting.specular += lightColor * (lobePrimary * hairSpecularIntensity.x + lobeSecondary * hairSpecularIntensity.y * skin.albedo) * lightWrap * lightShadow;

	// 투과 역광. (빛을 등진 가닥이 비쳐 보인다)
	float backlight = pow(max(dot(skinViewDirection, -lightDirection), 0.0), 6.0);
	lighting.specular += lightColor * skin.albedo * backlight * hairSpecularIntensity.z * lightShadow;
#elif !defined(SKIN_OCCLUSION)
#ifndef SKIN_FLUID
	float diffuseDotLight = max(dot(skin.diffuseNormal, lightDirection), 0.0);
#ifdef SKIN_EYE
	// 홍채는 각막 안쪽에서 굴절된 빛을 받아 밝기가 넓게 퍼진다
	float wrapped = max(dot(skin.diffuseNormal, lightDirection) * 0.6 + 0.4, 0.0);
	diffuseDotLight = mix(diffuseDotLight, wrapped, skin.irisMask);
#endif
	// 확산 조도는 부드러운 노멀, 스펙큘러는 디테일 노멀.
	lighting.irradiance += lightColor * diffuseDotLight * lightShadow;
#endif
	float normalDotLight = max(dot(skinNormal, lightDirection), 0.0);
	if (normalDotLight > 0.0) {
		vec3 halfVector = normalize(skinViewDirection + lightDirection);
		float normalDotHalf = max(dot(skinNormal, halfVector), 0.0);
		float viewDotHalf = max(dot(skinViewDirection, halfVector), 0.0);
		float fresnel = skin.fresnelBase + (1.0 - skin.fresnelBase) * pow(1.0 - viewDotHalf, 5.0);
#if defined(SKIN_EYE) || defined(SKIN_FLUID)
		lighting.specular += lightColor * fresnel * skinSpecularLobe(normalDotHalf, normalDotLight, skin.normalDotView, skin.roughness) * SKIN_PI * normalDotLight * lightShadow;
#else
		float lobeWide = skinSpecularLobe(normalDotHalf, normalDotLight, skin.normalDotView, skin.roughness);
		float lobeTight = skinSpecularLobe(normalDotHalf, normalDotLight, skin.normalDotView, clamp(skin.roughness * 0.65, 0.2, 1.0));
		lighting.specular += lightColor * fresnel * (0.8 * lobeWide + 0.2 * lobeTight) * SKIN_PI * normalDotLight * lightShadow;
#endif
	}
#if !defined(SKIN_EYE) && !defined(SKIN_FLUID)
	// 잔털. (스침각에서 빛을 감싸는 옅은 산란, 림 라이트에 특히 반응, 피부색을 띠고 눈꺼풀 가장자리 같은 좁은 면에서 흰 줄이 되지 않게 약하게)
	float geometryDotView = max(dot(skinGeometryNormal, skinViewDirection), 0.0);
	float wrapDotLight = max(dot(skinGeometryNormal, lightDirection) * 0.5 + 0.5, 0.0);
	lighting.specular += lightColor * mix(vec3(1.0), skin.albedo * 2.0, 0.5) * pow(1.0 - geometryDotView, 5.0) * wrapDotLight * sheenStrength * 0.5 * lightShadow;
#endif
#endif
}

// 간접광 더하기와 부위의 그늘 걸기. (빛을 다 더한 뒤 한 번, ambient 는 확산 노멀이 받는 바탕빛, reflectedLight 는 환경 BRDF 까지 곱한 반사빛)
void addSkinIndirect(inout SkinLighting lighting, SkinSurface skin, vec3 ambient, vec3 reflectedLight) {
#if defined(SKIN_HAIR_MODEL)
	lighting.irradiance += ambient * skin.rootShade;
#elif defined(SKIN_EYE)
	lighting.irradiance += ambient * 1.1;
	lighting.irradiance *= skin.irisDepthShade;
	lighting.specular += reflectedLight * 1.1;
	// 눈꺼풀이 감길수록 눈알은 눈꺼풀 그늘에 들어간다 (틈 사이로 흰 하이라이트가 비치지 않게)
	float lidShade = 1.0 - eyeClosure * 0.75;
	lighting.irradiance *= lidShade;
	lighting.specular *= lidShade * lidShade;
#elif defined(SKIN_FLUID)
	lighting.specular += reflectedLight;
	lighting.specular *= 1.2;
#elif !defined(SKIN_OCCLUSION)
	lighting.irradiance += ambient * skin.occlusion * mix(1.0, skin.cavity, 0.5);
	lighting.specular += reflectedLight * skin.occlusion;
	lighting.specular *= skin.cavity;
#endif
}
`;

// 스킨 모형 꼴의 피부 프래그먼트 셰이더. (선형 HDR, 화면 공간 SSS 를 위해 조도 / 알베도 / 스펙큘러를 분리 출력)
// - 조명: 방향광 3개(0번은 섀도우 맵 수신) + 3색 반구 앰비언트 + 조명 방향의 소프트박스 반사 환경. (HumanSkinRenderer 가 넣는 값)
// - 출력 0: 확산 조도(rgb) + SSS 마스크(a) / 1: 선형 알베도(rgb) + 커버리지(a) / 2: 스펙큘러(rgb) / 3: 월드 노멀(rgb).
const SKIN_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
in vec3 worldPosition;
in vec3 worldNormal;
in vec2 fragmentTextureCoordinate;
in vec4 lightSpacePosition;
uniform sampler2D baseColorTexture;
uniform sampler2D normalTexture;
uniform sampler2D specularTexture;
uniform sampler2D metallicRoughnessTexture;
uniform sampler2D occlusionTexture;
uniform sampler2D opacityTexture;
uniform sampler2D detailHeightTexture;
uniform sampler2D microTexture;
uniform sampler2D maskAtlasTexture;
uniform sampler2D layerNormalTexture;
uniform sampler2D layerColorTexture;
uniform sampler2D auxiliaryTexture;
uniform vec3 baseColorFactor;
uniform float roughnessFactor;
uniform int useAlphaCutout;
uniform bool isNormalMapTwoChannel;
uniform float subsurfaceFactor;
#ifdef SHADOW_FILTER_PCSS
uniform highp sampler2D shadowMapTexture;
uniform vec4 shadowFilterSettings;
#else
uniform highp sampler2DShadow shadowMapTexture;
#endif
uniform float shadowStrength;
uniform float shadowTexelSize;
uniform float shadowSoftness;
uniform int shadowSampleCount;
uniform vec3 cameraPosition;
uniform vec3 lightDirections[3];
uniform vec3 lightColors[3];
uniform vec3 ambientSkyColor;
uniform vec3 ambientHorizonColor;
uniform vec3 ambientGroundColor;
uniform float normalStrength;
uniform float detailStrength;
uniform float detailTexelSize;
uniform float cavityStrength;
uniform vec2 roughnessRange;
uniform float specularStrength;
uniform float sheenStrength;
uniform float subsurfaceAmount;
uniform float microTiling;
uniform float microStrength;
uniform int useWrinkleMaps;
uniform int wrinkleTileMask;
uniform vec3 wrinkleChannelWeights[${WRINKLE_CHANNEL_COUNT}];
uniform float wrinkleNormalStrength;
uniform float wrinkleColorStrength;
uniform float eyeIrisRadius;
uniform float eyePupilRadius;
uniform float eyeIrisDepth;
uniform float eyeClosure;
uniform vec3 hairSpecularShift;
uniform vec3 hairSpecularPower;
uniform vec3 hairSpecularIntensity;
uniform float hairRootShade;
layout(location = 0) out vec4 irradianceOutput;
layout(location = 1) out vec4 albedoOutput;
layout(location = 2) out vec4 specularOutput;
layout(location = 3) out vec4 normalOutput;

const float PI = 3.14159265;

// 포아송 원판. (24 표본, 프래그먼트마다 회전, 앞쪽 표본부터 쓴다)
const vec2 POISSON_DISK[${SKIN_SHADOW_SAMPLE_COUNT}] = vec2[](
	vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
	vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
	vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598),
	vec2(0.130, 0.240), vec2(-0.520, 0.120), vec2(0.310, -0.150), vec2(-0.110, -0.680),
	vec2(0.700, 0.240), vec2(-0.450, 0.780), vec2(0.020, 0.930), vec2(-0.950, -0.300),
	vec2(0.630, -0.740), vec2(-0.240, 0.060), vec2(0.280, 0.520), vec2(-0.610, -0.250));
// 인터리브드 그래디언트 잡음. (Jorge Jimenez, SIGGRAPH 2014 Next Generation Post Processing in Call of Duty: Advanced Warfare 발표에 실린 식)
float interleavedGradientNoise(vec2 screenPosition) {
	return fract(52.9829189 * fract(dot(screenPosition, vec2(0.06711056, 0.00583715))));
}
#ifdef SHADOW_FILTER_PCSS
${SHADOW_PCSS_GLSL}#endif

// 섀도우. (회전 포아송 PCF, 비교 샘플러, 경사 비례 바이어스)
// - 품질 항목 shadowFilter 를 따른다. (SkinnedModelRenderer 의 그림자 거르기 설정) 기본 3x3 PCF 는 이 회전 포아송 PCF, SHADOW_FILTER_HARD 는 비교 한 번(치우침에 거르기 반지름의 비 1 / 1.5), SHADOW_FILTER_PCSS 는 PCSS 다.
${SKIN_SHADOW_FACTOR_GLSL}
// 재질의 텍스처와 값. (텍스처 슬롯은 모두 묶여 있다)
#define SKIN_WRINKLE
vec4 readSkinBaseColorTexel(vec2 textureCoordinate) {
	return texture(baseColorTexture, textureCoordinate);
}
vec3 readSkinNormalMap(vec2 textureCoordinate) {
	vec3 tangentNormal = texture(normalTexture, textureCoordinate).xyz * 2.0 - 1.0;
	// 두 채널(BC5) 노멀 맵이면 xy 에서 z 를 되살린다.
	if (isNormalMapTwoChannel) {
		tangentNormal.z = sqrt(max(0.0, 1.0 - dot(tangentNormal.xy, tangentNormal.xy)));
	}
	return tangentNormal;
}
float readSkinSpecularMap(vec2 textureCoordinate) {
	return texture(specularTexture, textureCoordinate).r;
}
float readSkinRoughnessMap(vec2 textureCoordinate) {
	return texture(metallicRoughnessTexture, textureCoordinate).g;
}
float readSkinOcclusionMap(vec2 textureCoordinate) {
	return texture(occlusionTexture, textureCoordinate).r;
}
float readSkinDetailHeight(vec2 textureCoordinate) {
	return texture(detailHeightTexture, textureCoordinate).r;
}
float readSkinDetailHeightAverage(vec2 textureCoordinate) {
	return textureLod(detailHeightTexture, textureCoordinate, 4.0).r;
}
vec4 readSkinMicro(vec2 textureCoordinate) {
	return texture(microTexture, textureCoordinate);
}
vec4 readSkinLayerNormal(vec2 textureCoordinate) {
	return texture(layerNormalTexture, textureCoordinate);
}
vec4 readSkinLayerColor(vec2 textureCoordinate) {
	return texture(layerColorTexture, textureCoordinate);
}
// sRGB → 선형. (색 텍스처는 8비트 sRGB 로 올리고 여기서 디코드한다)
vec3 decodeSkinBaseColor(vec3 encoded) {
	return pow(max(encoded, vec3(0.0)), vec3(2.2));
}
vec3 decodeSkinLayerColor(vec3 encoded) {
	return pow(max(encoded, vec3(0.0)), vec3(2.2));
}
vec3 readSkinTint() {
	return baseColorFactor;
}
bool isSkinWrinkled() {
	return useWrinkleMaps == 1 && wrinkleTileMask != 0;
}

${SKIN_SURFACE_GLSL}
// 스튜디오 반사 환경. (3색 반구 + 조명 방향의 소프트박스, 러프니스만큼 넓어진다)
vec3 studioEnvironment(vec3 direction, float roughness) {
	float upness = direction.y;
	vec3 environment = upness > 0.0 ? mix(ambientHorizonColor, ambientSkyColor, upness) : mix(ambientHorizonColor, ambientGroundColor, -upness);
	for (int lightIndex = 0; lightIndex < 3; ++lightIndex) {
		float cosine = dot(direction, normalize(lightDirections[lightIndex]));
		float innerCosine = mix(0.985, 0.55, roughness);
		float outerCosine = mix(0.92, 0.1, roughness);
		environment += lightColors[lightIndex] * smoothstep(outerCosine, innerCosine, cosine) * 0.09;
	}
	return environment;
}

// 환경 BRDF. (분할 합의 F0 크기와 치우침)
// - GGX 분포, Smith Schlick-GGX 가림(k = alpha / 2, alpha = 거칠기 제곱), Schlick 프레넬의 적분을 거칠기 41 x N.V 41 칸에서 직접 셈하고(GGX 중요도 표본 16384), 엔진이 고른 꼴로 최소 제곱 맞춤했다.
// - 꼴: 기저 (1, v, v^2, (1 - v)^5, (1 - v)^10, exp(-v / (0.03 + 0.5 r^2))) 마다 거칠기 r 의 5 차 다항식. 표와의 오차 실효값은 크기 0.002, 치우침 0.006.
const float ENVIRONMENT_BRDF_SCALE[36] = float[36](
	1.01699, -0.462087, -4.78649, 10.9375, -13.0907, 8.23938,
	-0.0482927, 1.36293, 8.33234, -24.4386, 23.2876, -10.5187,
	0.0336012, -0.970407, -3.42552, 14.9976, -17.5714, 7.66053,
	-1.07537, 2.77434, -12.4562, 31.4601, -31.45, 11.1884,
	0.133159, -5.46128, 30.5112, -65.0372, 60.8288, -21.0635,
	-0.110087, 3.88285, -4.01684, -3.5935, 9.59612, -7.3835);
const float ENVIRONMENT_BRDF_BIAS[36] = float[36](
	0.255199, -7.48498, 49.5645, -116.779, 111.03, -37.5437,
	-0.647375, 19.0528, -127.332, 306.515, -301.688, 105.404,
	0.39846, -11.7169, 78.5122, -190.809, 190.983, -67.8913,
	0.263929, 20.7049, -128.3, 269.923, -244.066, 81.3211,
	0.773071, -19.3793, 86.5221, -162.018, 140.409, -46.3276,
	-0.368092, 1.32691, 8.47847, -23.211, 23.5474, -8.63813);

vec2 environmentBrdf(float roughness, float normalDotView) {
	float clampedRoughness = clamp(roughness, 0.0, 1.0);
	float fresnelTerm = pow(clamp(1.0 - normalDotView, 0.0, 1.0), 5.0);
	float basisList[6] = float[6](1.0, normalDotView, normalDotView * normalDotView, fresnelTerm, fresnelTerm * fresnelTerm, exp(-normalDotView / (0.03 + 0.5 * clampedRoughness * clampedRoughness)));
	vec2 result = vec2(0.0);
	for (int basisIndex = 0; basisIndex < 6; basisIndex++) {
		vec2 polynomial = vec2(0.0);
		for (int powerIndex = 5; powerIndex >= 0; powerIndex--) {
			polynomial = polynomial * clampedRoughness + vec2(ENVIRONMENT_BRDF_SCALE[basisIndex * 6 + powerIndex], ENVIRONMENT_BRDF_BIAS[basisIndex * 6 + powerIndex]);
		}
		result += polynomial * basisList[basisIndex];
	}
	return max(result, vec2(0.0));
}

vec3 hemisphereAmbient(vec3 direction) {
	float upness = direction.y;
	return upness > 0.0 ? mix(ambientHorizonColor, ambientSkyColor, upness) : mix(ambientHorizonColor, ambientGroundColor, -upness);
}

// 키 라이트(0번)의 그림자를 받는 몫. (눈, 차폐, 유체는 받지 않는다)
float readSkinShadowFactor(SkinSurface skin) {
#if defined(SKIN_EYE) || defined(SKIN_OCCLUSION) || defined(SKIN_FLUID)
	return 1.0;
#else
	float shadowFactor = 1.0;
#ifdef SKIN_HAIR_MODEL
	float keyDotLight = max(dot(skinGeometryNormal, normalize(lightDirections[0])) * 0.5 + 0.5, 0.0);
	if (shadowStrength > 0.001) {
		shadowFactor = mix(1.0, sampleShadowFactor(keyDotLight), shadowStrength * 0.85);
	}
#else
	float keyDotLight = max(dot(skin.diffuseNormal, normalize(lightDirections[0])), 0.0);
	if (shadowStrength > 0.001) {
		shadowFactor = mix(1.0, sampleShadowFactor(keyDotLight), shadowStrength);
	}
#endif
	return shadowFactor;
#endif
}

void main() {
	vec2 textureCoordinate = fragmentTextureCoordinate;

	// 도함수(dFdx, dFdy)와 밉을 스스로 고르는 texture 는 discard 앞에서 셈한다. (쿼드의 네 조각이 다 살아 있을 때)
	// 쿼드 일부가 discard 된 뒤의 도함수는 GLSL ES 3.00 에서 정해지지 않아(6.4 절), 가장자리 조각의 밉 고르기와 가닥 탄젠트가 GPU 와 실행에 따라 달랐다.
	vec3 geometryNormal = normalize(worldNormal);
	vec3 viewDirection = normalize(cameraPosition - worldPosition);
	if (dot(geometryNormal, viewDirection) < 0.0) {
		geometryNormal = -geometryNormal;
	}
	mat3 tangentFrame = computeSkinTangentFrame(geometryNormal, worldPosition, textureCoordinate);
	SkinSurface skin = readSkinSurface(textureCoordinate, geometryNormal, viewDirection, tangentFrame);

	// 커버리지. (머리카락은 기본 색 알파, 그 외 컷아웃 머티리얼은 오파시티 텍스처 알파, 머리카락의 섞는 패스는 컷아웃이 버린 옅은 가장자리만)
#ifdef SKIN_HAIR_MODEL
#ifdef SKIN_FRINGE
	if (skin.coverage >= 0.5 || skin.coverage < 0.03) {
		discard;
	}
#else
	if (skin.coverage < 0.5) {
		discard;
	}
#endif
#else
	bool isCutoutDiscarded = false;
	if (useAlphaCutout == 1) {
		float opacity = texture(opacityTexture, textureCoordinate).a;
		isCutoutDiscarded = opacity < 0.5;
	}
#endif

	SkinLighting lighting = SkinLighting(vec3(0.0), vec3(0.0));
#ifndef SKIN_OCCLUSION
	float shadowFactor = readSkinShadowFactor(skin);
	for (int lightIndex = 0; lightIndex < 3; ++lightIndex) {
		addSkinLight(lighting, skin, normalize(lightDirections[lightIndex]), lightColors[lightIndex], lightIndex == 0 ? shadowFactor : 1.0);
	}
	vec3 reflection = reflect(-viewDirection, skinNormal);
	vec2 environmentScaleBias = environmentBrdf(skin.roughness, skin.normalDotView);
	addSkinIndirect(lighting, skin, hemisphereAmbient(skin.diffuseNormal), studioEnvironment(reflection, skin.roughness) * (skin.fresnelBase * environmentScaleBias.x + environmentScaleBias.y));
#endif

#if defined(SKIN_OCCLUSION)
	// 차폐는 조도와 스펙큘러를 어둡게만 한다.
	float darkness = skin.coverage * baseColorFactor.x;
	irradianceOutput = vec4(0.0, 0.0, 0.0, darkness);
	albedoOutput = vec4(0.0, 0.0, 0.0, 0.0);
	specularOutput = vec4(0.0, 0.0, 0.0, darkness * 0.6);
	normalOutput = vec4(0.0, 0.0, 0.0, 0.0);
#elif defined(SKIN_FLUID)
	// 유체는 스펙큘러만 얹는다.
	irradianceOutput = vec4(0.0, 0.0, 0.0, 0.0);
	albedoOutput = vec4(0.0, 0.0, 0.0, 0.0);
	specularOutput = vec4(lighting.specular, 0.5 * (skin.coverage * baseColorFactor.x));
	normalOutput = vec4(0.0, 0.0, 0.0, 0.0);
#elif defined(SKIN_HAIR_MODEL) && defined(SKIN_FRINGE)
	// 조도는 커버리지만큼 줄이고(알파만 기여) 색은 스펙큘러 버퍼에 얹는다 → (1 - a) x 바닥 + a x 머리카락
	irradianceOutput = vec4(0.0, 0.0, 0.0, skin.coverage * 2.0);
	albedoOutput = vec4(0.0, 0.0, 0.0, 0.0);
	specularOutput = vec4(lighting.irradiance * skin.albedo + lighting.specular, skin.coverage * 2.0);
	normalOutput = vec4(0.0, 0.0, 0.0, 0.0);
#elif defined(SKIN_HAIR_MODEL)
	irradianceOutput = vec4(lighting.irradiance * skin.albedo, 0.0);
	albedoOutput = vec4(1.0, 1.0, 1.0, 1.0);
	specularOutput = vec4(lighting.specular, 1.0);
	normalOutput = vec4(skinGeometryNormal, 1.0);
#elif defined(SKIN_EYE)
	irradianceOutput = vec4(lighting.irradiance * skin.albedo * baseColorFactor, 0.0);
	albedoOutput = vec4(1.0, 1.0, 1.0, 1.0);
	specularOutput = vec4(lighting.specular, 1.0);
	normalOutput = vec4(skinNormal, 1.0);
#else
	irradianceOutput = vec4(lighting.irradiance, subsurfaceAmount * subsurfaceFactor);
	albedoOutput = vec4(skin.albedo * baseColorFactor, 1.0);
	specularOutput = vec4(lighting.specular, 1.0);
	normalOutput = vec4(skinNormal, 1.0);
#endif
#ifndef SKIN_HAIR_MODEL
	if (isCutoutDiscarded) {
		discard;
	}
#endif
}
`;

// 스킨 모형 꼴의 피부 버텍스 셰이더. (기본 스키닝 / 모프 경로 + 머리카락 흔들림, 카드 탄젠트 텍스처의 가닥 좌표(a)가 클수록(끝) 크게 흔든다, 엔진 표준 꼭짓점 꼴)
const SKIN_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 1) in vec3 vertexNormal;
layout(location = 5) in vec4 vertexJoints;
layout(location = 6) in vec4 vertexWeights;
layout(location = 12) in vec4 vertexUv;
uniform mat4 modelMatrix;
uniform mat4 viewProjectionMatrix;
uniform mat4 lightViewProjectionMatrix;
${JOINT_BLOCK_GLSL}
#ifdef SKIN_HAIR
uniform sampler2D layerNormalTexture;
uniform vec4 hairSway;
${SKIN_HAIR_SWAY_GLSL}#endif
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

#ifdef SKIN_HAIR
	// 머리카락 흔들림. (hairSway: x 진폭(m), y 시간, z 주파수)
	if (hairSway.x > 0.0) {
		skinnedPosition.xyz += readHairSwayOffset(skinnedPosition.xyz, textureLod(layerNormalTexture, vertexUv.xy, 0.0).a, hairSway.x, hairSway.y * hairSway.z);
	}
#endif
	worldPosition = skinnedPosition.xyz;
	worldNormal = normalize(mat3(modelMatrix) * mat3(skinMatrix) * normalize(morphedNormal));
	fragmentTextureCoordinate = vertexUv.xy;
	lightSpacePosition = lightViewProjectionMatrix * skinnedPosition;
	gl_Position = viewProjectionMatrix * skinnedPosition;
}
`;

// 컷아웃 깊이 버텍스 셰이더. (섀도우 맵 캐스팅, 머리카락 / 속눈썹의 투명 영역을 오파시티로 제거하기 위해 UV 를 넘긴다, 엔진 표준 꼭짓점 꼴)
const CUTOUT_DEPTH_VERTEXSHADER_SOURCE = `#version 300 es
layout(location = 0) in vec3 vertexPosition;
layout(location = 5) in vec4 vertexJoints;
layout(location = 6) in vec4 vertexWeights;
layout(location = 12) in vec4 vertexUv;
uniform mat4 modelMatrix;
uniform mat4 lightViewProjectionMatrix;
${JOINT_BLOCK_GLSL}
out vec2 fragmentTextureCoordinate;
${MORPH_GLSL}
void main() {
	vec3 morphedPosition = vertexPosition;
	vec3 morphedNormal = vec3(0.0, 1.0, 0.0);
	applyMorphTargets(morphedPosition, morphedNormal);
	mat4 skinMatrix = vertexWeights.x * jointMatrices[int(vertexJoints.x)]
		+ vertexWeights.y * jointMatrices[int(vertexJoints.y)]
		+ vertexWeights.z * jointMatrices[int(vertexJoints.z)]
		+ vertexWeights.w * jointMatrices[int(vertexJoints.w)];
	fragmentTextureCoordinate = vertexUv.xy;
	gl_Position = lightViewProjectionMatrix * modelMatrix * skinMatrix * vec4(morphedPosition, 1.0);
}
`;

// 컷아웃 깊이 프래그먼트 셰이더. (커버리지 텍스처 알파 0.5 미만 제거)
const CUTOUT_DEPTH_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D coverageTexture;
void main() {
	if (texture(coverageTexture, fragmentTextureCoordinate).a < 0.5) {
		discard;
	}
}
`;


//==============================================================================
// 부위 번호의 재질 키워드. (피부거나 모르는 번호면 null)
//==============================================================================
/**
 * @param { number } shadingMode - 부위. (SKIN_SHADING_SKIN, EYE, HAIR, OCCLUSION, FLUID, FACIALHAIR)
 * @returns { string | null } 재질 키워드. (SKIN_SHADING_KEYWORD_DEFINE_TABLE 의 이름)
 */
export function readSkinShadingKeyword(shadingMode) {
	const keyword = SKIN_SHADING_KEYWORD_LIST[shadingMode];
	return keyword !== undefined ? keyword : null;
}

//==============================================================================
// 부위가 머리카락 셈인지. (머리카락과 얼굴 털)
//==============================================================================
/**
 * @param { number } shadingMode - 부위.
 * @returns { boolean } 머리카락 셈이면 true.
 */
export function isSkinHairShading(shadingMode) {
	return shadingMode === SKIN_SHADING_HAIR || shadingMode === SKIN_SHADING_FACIALHAIR;
}

//==============================================================================
// 부위가 섞는 패스에만 그리는 것인지. (차폐와 유체)
//==============================================================================
/**
 * @param { number } shadingMode - 부위.
 * @returns { boolean } 섞는 패스 전용이면 true.
 */
export function isSkinOverlayShading(shadingMode) {
	return shadingMode === SKIN_SHADING_OCCLUSION || shadingMode === SKIN_SHADING_FLUID;
}

//==============================================================================
// 그리기 하나의 부위 정의 이름. (부위와 옅은 가장자리, 피부면 빈 배열, 셰이더의 정의 차례)
//==============================================================================
/**
 * @param { number } shadingMode - 부위.
 * @param { boolean } isFringe - 머리카락의 옅은 가장자리를 섞는 패스인지.
 * @returns { Array<string> } 정의 이름. ("SKIN_EYE" 같은 것)
 */
export function readSkinShadingDefineNameList(shadingMode, isFringe) {
	const keyword = readSkinShadingKeyword(shadingMode);
	const defineNameList = keyword !== null ? [SKIN_SHADING_KEYWORD_DEFINE_TABLE[keyword]] : [];
	if (isFringe && isSkinHairShading(shadingMode)) {
		defineNameList.push(SKIN_SHADING_KEYWORD_DEFINE_TABLE.skinFringe);
	}
	return defineNameList;
}

//==============================================================================
// 셰이더 글의 #version 줄 뒤에 정의 넣기. (정의가 없으면 그대로)
//==============================================================================
/**
 * @param { string } shaderSource - 셰이더 소스.
 * @param { Array<string> } defineNameList - 정의 이름.
 * @returns { string } 넣은 소스.
 */
export function insertSkinShadingDefines(shaderSource, defineNameList) {
	const defineText = defineNameList.map((defineName) => `#define ${defineName}\n`).join("");
	return shaderSource.replace(/^(#version[^\n]*\n)/, `$1${defineText}`);
}

//==============================================================================
// 사람 피부 셰이더의 패스 하나 소스 짓기. (SKIN_SHADER 의 소스 짓기, 부위는 재질 낱말에 그 비트를 적었을 때만 켠다)
// - shadowCaster 의 알파 시험은 머리카락 컷아웃 그림자 깊이고, 알파 시험 없는 그림자 깊이는 PBR 셰이더(vanilla/lit)의 것을 같이 쓴다.
//==============================================================================
/**
 * @param { object } request - Shader.readProgramSources 가 푼 요청.
 * @returns { object | null } { vertexShader, fragmentShader, attributeLocationTable } (forward 와 shadowCaster 밖이면 null)
 */
function composeSkinShaderSources(request) {
	switch (request.pass) {
		case ShaderPass.forward: {
			const defineNameList = System.Object.entries(SKIN_SHADING_KEYWORD_DEFINE_TABLE).filter(([keyword]) => request.materialKeywordMask >= 0 && (request.materialKeywordMask & SKIN_SHADER.readMaterialKeywordBit(keyword)) !== 0).map(([keyword, defineName]) => defineName);
			return { vertexShader: insertSkinShadingDefines(SKIN_VERTEXSHADER_SOURCE.trim(), defineNameList), fragmentShader: insertSkinShadingDefines(SKIN_FRAGMENTSHADER_SOURCE.trim(), defineNameList), attributeLocationTable: null };
		}
		case ShaderPass.shadowCaster: {
			if (request.isAlphaTested) {
				return { vertexShader: CUTOUT_DEPTH_VERTEXSHADER_SOURCE.trim(), fragmentShader: CUTOUT_DEPTH_FRAGMENTSHADER_SOURCE.trim(), attributeLocationTable: null };
			}
			return ShaderLibrary.find("vanilla/lit").readProgramSources({ pass: ShaderPass.shadowCaster });
		}
		default: {
			return null;
		}
	}
}

// 사람 피부 셰이더. (ShaderLibrary 의 "vanilla/skin", 스킨 모형 꼴, HumanSkinRenderer 가 그린다)
// - 재질 키워드는 부위 skinEye, skinHair, skinOcclusion, skinFluid, skinFacialHair(아무것도 없으면 피부)와 머리카락의 옅은 가장자리 skinFringe 다. 한 프로그램에 부위 하나다.
export const SKIN_SHADER = new Shader({
	name: "vanilla/skin",
	passList: [ShaderPass.forward, ShaderPass.shadowCaster],
	materialKeywordList: System.Object.keys(SKIN_SHADING_KEYWORD_DEFINE_TABLE),
	composeSources: composeSkinShaderSources,
});
ShaderLibrary.register(SKIN_SHADER);
