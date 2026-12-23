//==============================================================================
// 해 그림자 받기의 갈래 셰이더 글. (캐릭터 그림자 칸과 그림자 꿰뚫음, 툰 몸과 메시 꼴 Lit 이 같이 쓴다)
// - 두 갈래 가운데 하나라도 켠 몸은 해 그림자 받기 함수(SUN_SHADOW_CHUNK 의 readShadow)를 이 글의 readShadow 로 바꿔 넣는다. 끈 몸의 글은 그대로다.
// - 캐릭터 칸(TOON_CHARACTER_SHADOW): 캐릭터만 담는 촘촘한 그림자 칸이 해 그림자와 같은 깊이 텍스처 안에 있다. (ShadowMap.setCharacterShadowEnabled, 샘플러가 늘지 않는다)
//   그 판을 받는 몸은 칸 자리(sceneShadowRegion, characterShadowRegion)로 옮겨 읽는다. 읽는 자리를 칸의 바깥 텍셀 가운데까지로 막아, 거르기가 칸 경계에서 옆 칸의 깊이를 읽지 않는다.
//   받는 그리기(receivesCharacterShadow)는 장면 칸과 캐릭터 칸을 모두 읽어 더 어두운 쪽을 쓴다. (겹친 자리가 두 번 어두워지지 않는다)
//   언리얼 프리미티브의 cast_inset_shadow (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/PrimitiveComponent) 와 같은 자리의 기능이다. "Whether this component should create a per-object shadow that gives higher effective shadow resolution."
// - 그림자 꿰뚫음(TOON_SHADOW_EXTINCTION): 가린 것을 지난 두께에 따라 그림자가 옅어진다. 받는 몫은 exp(-k x 두께) 이고 k 는 그리기 꼴 shadowExtinction (1 / 월드 거리) 이다.
//   두께는 받는 면의 깊이(치우침을 걸기 전, 월드 자리에서 다시 셈한다)에서 그림자 판의 깊이를 뺀 월드 거리다. 직교 투영이라 깊이가 거리에 비례한다.
//   비교를 끈 샘플러로 날 깊이를 읽어 텍셀마다 셈한다. hard 와 pcf3x3 은 하드웨어 쌍선형 비교와 같은 무게(2x2, 4x4)를 손으로 걸고, PCSS 는 거르기 표본마다 셈한다.
//   언리얼 툰 프로필 shadow_extinction_coefficient (https://dev.epicgames.com/documentation/en-us/unreal-engine/python-api/class/ToonProfileStruct)
//   "Defines how deep light will penetrate inside the model for the shadow map occluder distance.", "A value of 1 means that exp(-1)=36% of the energy will remain after 1 meter."
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 몸 정점 셰이더(SOLID_VERTEX_BODY)의 닻과 캐릭터 칸 글. (칸 자리와 치우침을 장면 칸과 같은 셈으로 낸다)
export const CHARACTER_SHADOW_VERTEX_HEAD_ANCHOR = "out vec4 lightSpacePosition;\n";
export const CHARACTER_SHADOW_VERTEX_HEAD_GLSL = `out vec4 lightSpacePosition;
// 캐릭터 그림자 칸. (빛 보기 투영 행렬, 치우침은 x 깊이, y 노멀 월드 거리, z 기울기 깊이, w 기울기 상한)
uniform mat4 characterLightViewProjectionMatrix;
uniform vec4 characterShadowBias;
out vec4 characterLightSpacePosition;
`;
export const CHARACTER_SHADOW_VERTEX_BODY_ANCHOR = "\tlightSpacePosition.z -= 2.0 * (shadowBias.x + shadowBias.z * shadowSlope) * lightSpacePosition.w;\n";
export const CHARACTER_SHADOW_VERTEX_BODY_GLSL = `	lightSpacePosition.z -= 2.0 * (shadowBias.x + shadowBias.z * shadowSlope) * lightSpacePosition.w;
	// 캐릭터 칸의 자리와 치우침. (장면 칸과 같은 셈을 그 칸의 행렬과 텍셀 크기로)
	vec3 characterLightDirection = normalize(vec3(characterLightViewProjectionMatrix[0][2], characterLightViewProjectionMatrix[1][2], characterLightViewProjectionMatrix[2][2]));
	float characterShadowCosine = clamp(abs(dot(worldNormal, characterLightDirection)), 0.0001, 1.0);
	float characterShadowSlope = min(sqrt(1.0 - characterShadowCosine * characterShadowCosine) / characterShadowCosine, characterShadowBias.w);
	characterLightSpacePosition = characterLightViewProjectionMatrix * vec4(position.xyz + worldNormal * characterShadowBias.y, 1.0);
	characterLightSpacePosition.z -= 2.0 * (characterShadowBias.x + characterShadowBias.z * characterShadowSlope) * characterLightSpacePosition.w;
`;

// 갈래 정의. (받기 함수보다 앞에 둔다)
export const CHARACTER_SHADOW_DEFINE_GLSL = "#define TOON_CHARACTER_SHADOW\n";
export const SHADOW_EXTINCTION_DEFINE_GLSL = "#define TOON_SHADOW_EXTINCTION\n";

// 해 그림자 받기. (SUN_SHADOW_CHUNK 를 대신한다, readShadow, PCSS 갈래는 SHADOW_PCSS_GLSL 의 돌림 잡음과 원판 자리를 쓴다)
export const SHADOW_REGION_GLSL = `#ifdef TOON_CHARACTER_SHADOW
// 캐릭터 그림자 칸. (두 칸의 텍스처 안 자리는 xy 옮김, zw 배, 고르기는 x 캐릭터 칸을 받으면 1, y 캐릭터 칸의 텍셀 하나, 거르기 값은 shadowFilterSettings 와 같은 꼴)
in vec4 characterLightSpacePosition;
uniform vec4 sceneShadowRegion;
uniform vec4 characterShadowRegion;
uniform vec2 characterShadowSettings;
uniform vec4 characterShadowFilterSettings;
#endif
#ifdef TOON_SHADOW_EXTINCTION
// 그림자 꿰뚫음. (깊이 1 의 월드 거리 x k, x 장면 칸, y 캐릭터 칸)
uniform vec2 shadowExtinctionScale;
#ifdef TOON_CHARACTER_SHADOW
uniform mat4 characterLightViewProjectionMatrix;
#endif
// 받는 면의 깊이. (치우침을 걸기 전, 0 ~ 1)
float readShadowReceiverDepth(mat4 lightMatrix) {
	return dot(vec4(lightMatrix[0][2], lightMatrix[1][2], lightMatrix[2][2], lightMatrix[3][2]), vec4(worldPosition, 1.0)) * 0.5 + 0.5;
}
#endif
// 칸 안 자리(0 ~ 1)를 그림자 텍스처의 자리로. (칸의 바깥 텍셀 가운데까지로 막아 옆 칸을 읽지 않는다, 칸이 하나인 판은 그대로)
vec2 readShadowRegionCoordinate(vec2 coordinate, vec4 region, float texelSize) {
#ifdef TOON_CHARACTER_SHADOW
	return region.xy + clamp(coordinate, vec2(0.5 * texelSize), vec2(1.0 - 0.5 * texelSize)) * region.zw;
#else
	return coordinate;
#endif
}
#if defined(TOON_NO_SHADOW_COMPARE) || defined(TOON_SHADOW_EXTINCTION)
// 날 깊이 하나의 받는 몫. (가리지 않으면 1, 가리면 꿰뚫음 exp(-k x 두께), 꿰뚫음 갈래가 없으면 0)
float readShadowDepthLight(float depth, float compareDepth, float receiverDepth, float extinctionScale) {
	if (compareDepth <= depth) {
		return 1.0;
	}
#ifdef TOON_SHADOW_EXTINCTION
	return exp(-extinctionScale * max(receiverDepth - depth, 0.0));
#else
	return 0.0;
#endif
}
#endif
// 칸 하나의 받는 몫. (칸 밖이면 1)
float readShadowRegion(vec4 regionPosition, vec4 region, float texelSize, vec4 filterSettings, float receiverDepth, float extinctionScale) {
	vec3 projected = regionPosition.xyz / regionPosition.w * 0.5 + 0.5;
	if (projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0 || projected.z > 1.0) {
		return 1.0;
	}
	float lit = 0.0;
#if defined(TOON_NO_SHADOW_COMPARE)
	// PCSS. (readPercentageCloserSoftShadow 와 같은 세 걸음)
	int sampleCount = int(filterSettings.y);
	float rotation = readShadowRotationNoise(gl_FragCoord.xy) * 6.28318531;
	float searchRadius = clamp(projected.z * filterSettings.z, 1.0, filterSettings.w) * texelSize;
	float blockerDepthSum = 0.0;
	float blockerCount = 0.0;
	for (int sampleIndex = 0; sampleIndex < 32; ++sampleIndex) {
		if (sampleIndex >= sampleCount) {
			break;
		}
		float depth = texture(shadowTexture, readShadowRegionCoordinate(projected.xy + readShadowVogelOffset(sampleIndex, sampleCount, rotation) * searchRadius, region, texelSize)).r;
		if (depth < projected.z) {
			blockerDepthSum += depth;
			blockerCount += 1.0;
		}
	}
	if (blockerCount < 0.5) {
		return 1.0;
	}
	float blockerDepth = blockerDepthSum / blockerCount;
	float filterRadius = clamp((projected.z - blockerDepth) * filterSettings.z, 1.0, filterSettings.w) * texelSize;
	for (int sampleIndex = 0; sampleIndex < 32; ++sampleIndex) {
		if (sampleIndex >= sampleCount) {
			break;
		}
		float depth = texture(shadowTexture, readShadowRegionCoordinate(projected.xy + readShadowVogelOffset(sampleIndex, sampleCount, rotation) * filterRadius, region, texelSize)).r;
		lit += readShadowDepthLight(depth, projected.z, receiverDepth, extinctionScale);
	}
	return lit / float(max(sampleCount, 1));
#elif defined(TOON_SHADOW_EXTINCTION)
	// 날 깊이로 하드웨어 쌍선형 비교와 같은 무게를 건다. (hard 는 2x2, 3x3 PCF 는 쌍선형 비교 아홉을 합친 4x4)
	vec2 texelPosition = projected.xy / texelSize - 0.5;
	vec2 baseTexel = floor(texelPosition);
	vec2 fraction = texelPosition - baseTexel;
	int firstOffset = TOON_USES_SOFT_SHADOW ? -1 : 0;
	int lastOffset = TOON_USES_SOFT_SHADOW ? 2 : 1;
	for (int offsetY = firstOffset; offsetY <= lastOffset; ++offsetY) {
		float weightY = offsetY == firstOffset ? 1.0 - fraction.y : (offsetY == lastOffset ? fraction.y : 1.0);
		for (int offsetX = firstOffset; offsetX <= lastOffset; ++offsetX) {
			float weightX = offsetX == firstOffset ? 1.0 - fraction.x : (offsetX == lastOffset ? fraction.x : 1.0);
			float depth = texture(shadowTexture, readShadowRegionCoordinate((baseTexel + vec2(float(offsetX), float(offsetY)) + 0.5) * texelSize, region, texelSize)).r;
			lit += weightX * weightY * readShadowDepthLight(depth, projected.z, receiverDepth, extinctionScale);
		}
	}
	return TOON_USES_SOFT_SHADOW ? lit / 9.0 : lit;
#else
	if (!TOON_USES_SOFT_SHADOW) {
		return texture(shadowTexture, vec3(readShadowRegionCoordinate(projected.xy, region, texelSize), projected.z));
	}
	for (int offsetY = -1; offsetY <= 1; ++offsetY) {
		for (int offsetX = -1; offsetX <= 1; ++offsetX) {
			lit += texture(shadowTexture, vec3(readShadowRegionCoordinate(projected.xy + vec2(float(offsetX), float(offsetY)) * texelSize, region, texelSize), projected.z));
		}
	}
	return lit / 9.0;
#endif
}
float readShadow() {
	if (shadowEnabled < 0.5) {
		return 1.0;
	}
	vec4 region = vec4(0.0, 0.0, 1.0, 1.0);
	float receiverDepth = 0.0;
	float extinctionScale = 0.0;
#ifdef TOON_CHARACTER_SHADOW
	region = sceneShadowRegion;
#endif
#ifdef TOON_SHADOW_EXTINCTION
	receiverDepth = readShadowReceiverDepth(lightViewProjectionMatrix);
	extinctionScale = shadowExtinctionScale.x;
#endif
	float lit = readShadowRegion(lightSpacePosition, region, shadowTexelSize, shadowFilterSettings, receiverDepth, extinctionScale);
#ifdef TOON_CHARACTER_SHADOW
	// 캐릭터 칸. (두 칸 가운데 더 어두운 쪽, 겹친 자리가 두 번 어두워지지 않는다)
	if (characterShadowSettings.x > 0.5) {
#ifdef TOON_SHADOW_EXTINCTION
		receiverDepth = readShadowReceiverDepth(characterLightViewProjectionMatrix);
		extinctionScale = shadowExtinctionScale.y;
#endif
		lit = min(lit, readShadowRegion(characterLightSpacePosition, characterShadowRegion, characterShadowSettings.y, characterShadowFilterSettings, receiverDepth, extinctionScale));
	}
#endif
	return mix(1.0, lit, shadowStrength);
}
`;
