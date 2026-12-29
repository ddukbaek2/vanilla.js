//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Node } from "../base/node.js";
import { Rect } from "../base/rect.js";
import { Vector2 } from "../base/vector2.js";
import { Engine } from "./engine.js";
import { Color } from "../base/color.js";
import { TransformNode } from "./node/transformnode.js";
import { TransformMatrix } from "../base/transformmatrix.js";
import { ShaderProgram, reportShaderBuildFailure } from "./graphic/shaderprogram.js";
import { ImageTextureCache } from "./graphic/imagetexturecache.js";
import { RenderTargetImage } from "./graphic/rendertargetimage.js";
import { DecodedImageStore } from "./graphic/decodedimagestore.js";
import { DynamicAtlas, readAtlasMinimumScale, readAtlasPadding } from "./graphic/dynamicatlas.js";
import { TextStringTextureCache } from "./graphic/textstringtexturecache.js";
import { WebGLStateCache } from "./graphic/webglstatecache.js";
import { GpuMemoryTracker } from "./graphic/gpumemorytracker.js";
import { FrameProfiler } from "./graphic/frameprofiler.js";
import { BackdropBlurRenderer, BACKDROP_BLUR_IDENTITY_SIGMA } from "./graphic/backdropblurrenderer.js";
import { ColorSpace, readColorSpace } from "./graphic/colorspace.js";
import { ScreenFramebuffer } from "./graphic/screenframebuffer.js";
import { PolylineStroke } from "./graphic/polylinestroke.js";
import { ScreenMsaaPath, ScreenMsaaResolvePath, QualityItem } from "./qualitysettings.js";
import * as Math from "../base/math.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DYNAMIC_ATLAS_SWEEP_FRAME_COUNT = 600; // 실행 중 아틀라스가 사라진 그림의 자리를 놓는 프레임 간격.

// 거리장 글자를 뜻하는 틴트 알파. (셰이더는 -1.5 보다 작은지로 가른다. -1 은 묶음 셰이더의 정점 색 쿼드. 가장자리를 더 부드럽게 하는 폭은 여기서 뺀다)
const DISTANCE_FIELD_TINT_ALPHA = -2;

// 거리장 글자의 덮인 정도 함수. (기본, 묶음, 셰이더 섞기 프래그먼트 셰이더가 같이 쓴다, 러스트 판과 같은 글)
// - distanceValue 는 거리장 텍셀 값(윤곽이 0.5), distanceParameter 는 틴트 자리에 실은 네 값이다. (writeDistanceFieldTextQuads)
//   빨강과 초록은 0 에서 1 까지의 거리를 텍스처 좌표로 적은 것, 파랑은 가장자리를 바깥으로 옮기는 거리, 알파는 -2 에서 부드러운 폭을 뺀 것. (둘 다 거리장 값)
// - 화면 화소 하나가 거리장에서 얼마인지를 텍스처 좌표의 미분으로 셈해(넓이의 제곱근이라 회전해도 같다), 옮긴 윤곽 둘레 화소 하나와 부드러운 폭으로 가장자리를 세운다.
// - 가장자리 폭의 바깥 끝이 거리장이 담는 거리를 넘으면 칸이 네모로 드러난다. 그래서 옮기는 거리를 먼저 그 안으로 자르고, 부드러운 폭은 남은 거리까지만 쓴다.
const DISTANCE_FIELD_FUNCTION_SOURCE = `float calculateDistanceFieldCoverage(float distanceValue, vec4 distanceParameter, vec2 horizontalDelta, vec2 verticalDelta) {
	vec2 horizontalStep = horizontalDelta / distanceParameter.rg;
	vec2 verticalStep = verticalDelta / distanceParameter.rg;
	float pixelStep = clamp(sqrt(abs(horizontalStep.x * verticalStep.y - horizontalStep.y * verticalStep.x)), 0.0001, 1.0);
	float offsetLimit = 0.5 - pixelStep * 0.5;
	float edgeOffset = clamp(distanceParameter.b, -offsetLimit, offsetLimit);
	float softness = max(-2.0 - distanceParameter.a, 0.0);
	float screenRange = 1.0 / min(pixelStep + softness, 1.0 - abs(edgeOffset) * 2.0);
	return clamp((distanceValue - 0.5 + edgeOffset) * screenRange + 0.5, 0.0, 1.0);
}
`;

// 버텍스 셰이더. (픽셀 좌표 → 클립 좌표)
const VERTEXSHADER_SOURCE = `#version 300 es
in vec2 vertexPosition;
in vec2 vertexTextureCoordinate;
uniform mat3 projectionMatrix;
uniform mat3 modelMatrix;
out vec2 fragmentTextureCoordinate;
void main() {
	vec3 transformedPosition = projectionMatrix * (modelMatrix * vec3(vertexPosition, 1.0));
	gl_Position = vec4(transformedPosition.xy, 0.0, 1.0);
	fragmentTextureCoordinate = vertexTextureCoordinate;
}
`;

// 프래그먼트 셰이더. (프리멀티플라이드 알파 출력)
// - 단색 도형은 1x1 흰색 텍스처를 바인드해 같은 경로로 처리한다.
// - tintColor 는 이미지 실루엣(알파) 안쪽에만 색을 덮는 틴트. (alpha 0 이면 비활성)
// - textureLodBias 는 밉맵 단계를 고를 때 더하는 값. (setImageMipmapBias, 음수면 더 큰 단계를 골라 또렷해진다)
// - tintColor 의 알파가 -2 이하면 거리장 글자다. (네 칸의 뜻은 DISTANCE_FIELD_FUNCTION_SOURCE, 틴트는 mainColor 에 미리 곱해 둔다)
const FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D mainTexture;
uniform vec4 mainColor;
uniform vec4 tintColor;
uniform float globalAlpha;
uniform float textureLodBias;
out vec4 outputColor;
${DISTANCE_FIELD_FUNCTION_SOURCE}
void main() {
	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate, textureLodBias);
	vec2 horizontalDelta = dFdx(fragmentTextureCoordinate);
	vec2 verticalDelta = dFdy(fragmentTextureCoordinate);
	vec3 tintedColor = mix(textureColor.rgb, tintColor.rgb * textureColor.a, tintColor.a);
	if (tintColor.a < -1.5) {
		textureColor = vec4(calculateDistanceFieldCoverage(textureColor.a, tintColor, horizontalDelta, verticalDelta));
		tintedColor = textureColor.rgb;
	}
	float finalAlpha = textureColor.a * mainColor.a * globalAlpha;
	vec3 finalColor = tintedColor * mainColor.rgb * mainColor.a * globalAlpha;
	outputColor = vec4(finalColor, finalAlpha);
}
`;

// 버텍스 1개당 float 수. (x, y, u, v)
// 파티클 배치 버텍스 셰이더. (정점마다 색을 실어 한 번의 드로우로 수백 개를 그린다)
const PARTICLE_VERTEXSHADER_SOURCE = `#version 300 es
in vec2 vertexPosition;
in vec2 vertexTextureCoordinate;
in vec4 vertexColor;
uniform mat3 projectionMatrix;
uniform mat3 modelMatrix;
out vec2 fragmentTextureCoordinate;
out vec4 fragmentColor;
void main() {
	vec3 transformedPosition = projectionMatrix * (modelMatrix * vec3(vertexPosition, 1.0));
	gl_Position = vec4(transformedPosition.xy, 0.0, 1.0);
	fragmentTextureCoordinate = vertexTextureCoordinate;
	fragmentColor = vertexColor;
}
`;

// 파티클 배치 프래그먼트 셰이더. (프리멀티플라이드 알파 출력)
const PARTICLE_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
in vec4 fragmentColor;
uniform sampler2D mainTexture;
uniform float globalAlpha;
uniform float textureLodBias;
out vec4 outputColor;
void main() {
	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate, textureLodBias);
	float finalAlpha = textureColor.a * fragmentColor.a * globalAlpha;
	vec3 finalColor = textureColor.rgb * fragmentColor.rgb * fragmentColor.a * globalAlpha;
	outputColor = vec4(finalColor, finalAlpha);
}
`;

// 하위 트리 그리기 경계를 읽어 두는 칸. (drawNode 가 읽은 바로 뒤에 견주고 버린다)
const subtreeCullRect = new Rect();
// 스프라이트 묶어 그리기의 자르기 사각형 표 칸 수. (0 번은 자르지 않는 칸, 차면 그때까지 쌓인 것을 그린다)
const BATCH_CLIP_SLOT_CAPACITY = 32;

// 스프라이트 묶어 그리기의 텍스처 칸 수 상한. (기기의 MAX_TEXTURE_IMAGE_UNITS 와 이 값 가운데 작은 것, PixiJS 와 같은 16)
const BATCH_TEXTURE_SLOT_LIMIT = 16;
// 묶음에 남겨 둘 수 있는 UI 뒤 흐림 결과 수. (넘으면 묶음을 먼저 그린다, 결과 칸이 끝없이 늘지 않게)
const BACKDROP_BLUR_PENDING_RESULT_LIMIT = 16;

// 자르지 않는 칸의 사각형 끝. (디바이스 픽셀, float 로 정확한 2^24)
const BATCH_UNCLIPPED_EXTENT = 16777216;

// 셰이더 자르기 경계가 화소 경계(또는 화소 가운데)에 놓였다고 보는 차이. (디바이스 픽셀, 변환 셈의 float 오차만 받는다)
const CLIP_EDGE_EPSILON = 1 / 256;
// 노드의 하위 트리가 보이는 사각형(화면과 걸린 자르기)과 놓인 꼴. (그리기 순회의 화면 밖 거르기)
const NODE_VISIBILITY_UNKNOWN = 0; // 모른다, 또는 걸친다. (자손을 저마다 본다)
const NODE_VISIBILITY_OUTSIDE = 1; // 다 밖이다. (건너뛴다)
const NODE_VISIBILITY_INSIDE = 2; // 다 안이다. (그 아래 자손은 견주지 않고 그린다)

//==============================================================================
// 자르기 경계가 화소 가운데(정수 + 0.5)에 걸쳤는지. (래스터 동점 규칙이 기기마다 다를 수 있는 자리)
//==============================================================================
function isClipEdgeOnPixelCenter(edge) {
	const fraction = edge - System.Math.floor(edge);
	return System.Math.abs(fraction - 0.5) < CLIP_EDGE_EPSILON;
}

//==============================================================================
// 묶음 정점 배열의 삼각형이 사각형에 닿는지. (정점은 BATCH_FLOATS_PER_VERTEX 간격, 앞 둘이 화면 화소 자리, 삼각형마다 경계 상자로 본다)
// - 경계 상자가 사각형과 변만 맞닿으면 닿지 않는다고 본다. (그 삼각형은 사각형 안의 화소 표본을 덮지 않는다)
// - 셋으로 나누어떨어지지 않는 남은 정점은 닿는다고 본다.
//==============================================================================
function isVertexDataOverlappingRect(vertexData, vertexOffset, vertexCount, leftX, topY, rightX, bottomY) {
	const triangleCount = System.Math.floor(vertexCount / 3);
	if (triangleCount * 3 !== vertexCount) {
		return true;
	}
	let offset = vertexOffset * BATCH_FLOATS_PER_VERTEX;
	for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
		const firstX = vertexData[offset];
		const firstY = vertexData[offset + 1];
		const secondX = vertexData[offset + BATCH_FLOATS_PER_VERTEX];
		const secondY = vertexData[offset + BATCH_FLOATS_PER_VERTEX + 1];
		const thirdX = vertexData[offset + BATCH_FLOATS_PER_VERTEX * 2];
		const thirdY = vertexData[offset + BATCH_FLOATS_PER_VERTEX * 2 + 1];
		offset += BATCH_FLOATS_PER_VERTEX * 3;
		const minimumX = System.Math.min(firstX, secondX, thirdX);
		const maximumX = System.Math.max(firstX, secondX, thirdX);
		const minimumY = System.Math.min(firstY, secondY, thirdY);
		const maximumY = System.Math.max(firstY, secondY, thirdY);
		if (maximumX > leftX && minimumX < rightX && maximumY > topY && minimumY < bottomY) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 둥근 흐림 판 가리기의 화소 거리. (BackdropBlurRenderer 가 셰이더에서 재는 둥근 네모 덮임과 같은 셈, 덮임은 1 - smoothstep(-0.75, 0.75, 거리))
//==============================================================================
/**
 * @param { Float64Array } maskShapeList 가리기 값 11 개. (localFromPixel 행렬 가로 행 둘, localOffset 둘, 둥근 네모 가운데 둘과 반 크기 둘, 모서리 반지름)
 * @param { number } pixelX 화소 가운데의 영역 텍셀 가로 자리.
 * @param { number } pixelY 화소 가운데의 영역 텍셀 세로 자리. (아래 줄이 0)
 * @returns { number } 화소 거리. (둥근 네모 밖이 양수, BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE 이상이면 덮임 0)
 */
function measureRoundRectPixelDistance(maskShapeList, pixelX, pixelY) {
	const localX = maskShapeList[0] * pixelX + maskShapeList[1] * pixelY + maskShapeList[4];
	const localY = maskShapeList[2] * pixelX + maskShapeList[3] * pixelY + maskShapeList[5];
	const centerOffsetX = localX - maskShapeList[6];
	const centerOffsetY = localY - maskShapeList[7];
	const radius = maskShapeList[10];
	const cornerOffsetX = System.Math.abs(centerOffsetX) - (maskShapeList[8] - radius);
	const cornerOffsetY = System.Math.abs(centerOffsetY) - (maskShapeList[9] - radius);
	const outsideX = System.Math.max(cornerOffsetX, 0);
	const outsideY = System.Math.max(cornerOffsetY, 0);
	const localDistance = System.Math.sqrt(outsideX * outsideX + outsideY * outsideY) + System.Math.min(System.Math.max(cornerOffsetX, cornerOffsetY), 0) - radius;
	let normalX = 0;
	let normalY = 1;
	if (cornerOffsetX > 0 && cornerOffsetY > 0) {
		const cornerLength = System.Math.sqrt(cornerOffsetX * cornerOffsetX + cornerOffsetY * cornerOffsetY);
		normalX = cornerOffsetX / cornerLength;
		normalY = cornerOffsetY / cornerLength;
	}
	else if (cornerOffsetX > cornerOffsetY) {
		normalX = 1;
		normalY = 0;
	}
	if (centerOffsetX < 0) {
		normalX = -normalX;
	}
	if (centerOffsetY < 0) {
		normalY = -normalY;
	}
	const gradientX = maskShapeList[0] * normalX + maskShapeList[2] * normalY;
	const gradientY = maskShapeList[1] * normalX + maskShapeList[3] * normalY;
	return localDistance / System.Math.sqrt(gradientX * gradientX + gradientY * gradientY);
}

//==============================================================================
// 직선과 축에 맞는 상자의 교차 구간. (직선은 기준 + t x 방향, 구간은 t 로)
//==============================================================================
/**
 * @param { number } baseX 기준 가로.
 * @param { number } baseY 기준 세로.
 * @param { number } directionX 방향 가로.
 * @param { number } directionY 방향 세로.
 * @param { number } minimumX 상자 왼쪽.
 * @param { number } minimumY 상자 위쪽.
 * @param { number } maximumX 상자 오른쪽.
 * @param { number } maximumY 상자 아래쪽.
 * @param { Float64Array } intervalList 구간을 담을 배열. ([처음 t, 끝 t])
 * @returns { boolean } 만나면 참.
 */
function intersectLineWithBox(baseX, baseY, directionX, directionY, minimumX, minimumY, maximumX, maximumY, intervalList) {
	let startT = -System.Infinity;
	let endT = System.Infinity;
	if (directionX === 0) {
		if (baseX < minimumX || baseX > maximumX) {
			return false;
		}
	}
	else {
		const firstT = (minimumX - baseX) / directionX;
		const secondT = (maximumX - baseX) / directionX;
		startT = System.Math.max(startT, System.Math.min(firstT, secondT));
		endT = System.Math.min(endT, System.Math.max(firstT, secondT));
	}
	if (directionY === 0) {
		if (baseY < minimumY || baseY > maximumY) {
			return false;
		}
	}
	else {
		const firstT = (minimumY - baseY) / directionY;
		const secondT = (maximumY - baseY) / directionY;
		startT = System.Math.max(startT, System.Math.min(firstT, secondT));
		endT = System.Math.min(endT, System.Math.max(firstT, secondT));
	}
	if (!(startT <= endT)) {
		return false;
	}
	intervalList[0] = startT;
	intervalList[1] = endT;
	return true;
}

//==============================================================================
// 둥근 흐림 판이 덮는 화소 구간 찾기. (영역 한 줄에서 가리기 덮임이 0 보다 큰 화소, 곧 화소 거리가 BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE 보다 작은 화소의 처음과 끝)
// - 둥근 네모를 그 거리만큼 넉넉히 넓힌 꼴(가로로 넓힌 상자, 세로로 넓힌 상자, 귀퉁이 원 넷, 덮임이 0 보다 큰 화소를 모두 품는다)과 줄이 만나는 구간에서 시작해
//   양 끝에서 안으로 화소마다 거리를 재며 좁힌다. (축에 맞고 축 배율이 같은 판은 거의 좁힐 일이 없다)
// - 두 엔진이 같은 64 비트 셈으로 같은 구간을 얻는다.
//==============================================================================
/**
 * @param { Float64Array } maskShapeList 가리기 값 11 개. (measureRoundRectPixelDistance)
 * @param { number } regionWidth 영역 폭. (화소)
 * @param { number } pixelY 줄 가운데의 영역 텍셀 세로 자리. (아래 줄이 0)
 * @param { Float64Array } spanList 찾은 구간을 담을 배열. ([처음 화소, 끝 화소 다음], 없으면 둘이 같다)
 */
function findRoundRectCoveredSpan(maskShapeList, regionWidth, pixelY, spanList) {
	const directionX = maskShapeList[0];
	const directionY = maskShapeList[2];
	const baseX = maskShapeList[1] * pixelY + maskShapeList[4];
	const baseY = maskShapeList[3] * pixelY + maskShapeList[5];
	const centerX = maskShapeList[6];
	const centerY = maskShapeList[7];
	const halfWidth = maskShapeList[8];
	const halfHeight = maskShapeList[9];
	const radius = maskShapeList[10];
	const innerHalfWidth = halfWidth - radius;
	const innerHalfHeight = halfHeight - radius;
	// 화소 거리 한도를 그리는 좌표로 바꾼 넓힘. (가로 변, 세로 변은 그 축의 배율, 귀퉁이는 배율의 가장 큰 값을 넘는 행렬 크기)
	const expandX = BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE * System.Math.sqrt(maskShapeList[0] * maskShapeList[0] + maskShapeList[1] * maskShapeList[1]);
	const expandY = BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE * System.Math.sqrt(maskShapeList[2] * maskShapeList[2] + maskShapeList[3] * maskShapeList[3]);
	const expandCorner = BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE * System.Math.sqrt(maskShapeList[0] * maskShapeList[0] + maskShapeList[1] * maskShapeList[1] + maskShapeList[2] * maskShapeList[2] + maskShapeList[3] * maskShapeList[3]);
	const intervalList = ROUND_RECT_SPAN_INTERVAL_LIST;
	let startT = System.Infinity;
	let endT = -System.Infinity;
	if (intersectLineWithBox(baseX, baseY, directionX, directionY, centerX - halfWidth - expandX, centerY - innerHalfHeight, centerX + halfWidth + expandX, centerY + innerHalfHeight, intervalList)) {
		startT = System.Math.min(startT, intervalList[0]);
		endT = System.Math.max(endT, intervalList[1]);
	}
	if (intersectLineWithBox(baseX, baseY, directionX, directionY, centerX - innerHalfWidth, centerY - halfHeight - expandY, centerX + innerHalfWidth, centerY + halfHeight + expandY, intervalList)) {
		startT = System.Math.min(startT, intervalList[0]);
		endT = System.Math.max(endT, intervalList[1]);
	}
	const cornerRadius = radius + expandCorner;
	const directionLengthSquared = directionX * directionX + directionY * directionY;
	for (let cornerIndex = 0; cornerIndex < 4; ++cornerIndex) {
		const offsetX = baseX - (cornerIndex % 2 === 0 ? centerX - innerHalfWidth : centerX + innerHalfWidth);
		const offsetY = baseY - (cornerIndex < 2 ? centerY - innerHalfHeight : centerY + innerHalfHeight);
		const halfLinear = offsetX * directionX + offsetY * directionY;
		const constant = offsetX * offsetX + offsetY * offsetY - cornerRadius * cornerRadius;
		const discriminant = halfLinear * halfLinear - directionLengthSquared * constant;
		if (discriminant > 0) {
			const root = System.Math.sqrt(discriminant);
			startT = System.Math.min(startT, (-halfLinear - root) / directionLengthSquared);
			endT = System.Math.max(endT, (-halfLinear + root) / directionLengthSquared);
		}
	}
	spanList[0] = 0;
	spanList[1] = 0;
	if (!(startT <= endT)) {
		return;
	}
	let firstColumn = System.Math.max(0, System.Math.ceil(startT - 0.5));
	let lastColumn = System.Math.min(regionWidth - 1, System.Math.floor(endT - 0.5));
	while (firstColumn <= lastColumn && measureRoundRectPixelDistance(maskShapeList, firstColumn + 0.5, pixelY) >= BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE) {
		firstColumn += 1;
	}
	while (lastColumn >= firstColumn && measureRoundRectPixelDistance(maskShapeList, lastColumn + 0.5, pixelY) >= BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE) {
		lastColumn -= 1;
	}
	if (firstColumn <= lastColumn) {
		spanList[0] = firstColumn;
		spanList[1] = lastColumn + 1;
	}
}

// 스프라이트 묶어 그리기 버텍스 셰이더. (정점은 쌓을 때 이미 디바이스 픽셀 좌표로 바꿔 둔다)
// - vertexSlot.x 는 텍스처 칸 번호, vertexSlot.y 는 자르기 사각형 표의 칸 번호다. (텍스처와 축에 맞는 자르기가 바뀌어도 묶음이 이어진다)
const BATCH_VERTEXSHADER_SOURCE = `#version 300 es
in vec2 vertexPosition;
in vec2 vertexTextureCoordinate;
in vec4 vertexColor;
in vec4 vertexTintColor;
in vec2 vertexSlot;
uniform mat3 projectionMatrix;
uniform vec4 clipRectList[${BATCH_CLIP_SLOT_CAPACITY}];
out vec2 fragmentTextureCoordinate;
out vec4 fragmentColor;
out vec4 fragmentTintColor;
flat out int fragmentTextureSlot;
flat out vec4 fragmentClipRect;
flat out float fragmentParticleAlpha;
void main() {
	vec3 transformedPosition = projectionMatrix * vec3(vertexPosition, 1.0);
	gl_Position = vec4(transformedPosition.xy, 0.0, 1.0);
	fragmentTextureCoordinate = vertexTextureCoordinate;
	fragmentColor = vertexColor;
	fragmentTintColor = vertexTintColor;
	fragmentTextureSlot = int(vertexSlot.x + 0.5);
	fragmentClipRect = clipRectList[int(vertexSlot.y + 0.5)];
	fragmentParticleAlpha = vertexTintColor.a < 0.0 && vertexTintColor.a > -1.5 ? vertexTintColor.r : -1.0;
}
`;

//==============================================================================
// 스프라이트 묶어 그리기 프래그먼트 셰이더 글 짓기. (기본 셰이더와 같은 셈. 정점 색은 mainColor.rgb * mainColor.a * globalAlpha 와 mainColor.a * globalAlpha)
// - 텍스처는 칸 수만큼의 샘플러 배열에 묶고 칸 번호로 고른다. (GLSL ES 3.00 은 샘플러 배열을 상수로만 짚을 수 있어 칸마다 갈래를 둔다, PixiJS 와 같은 꼴)
// - 자르기는 화소 가운데(gl_FragCoord)를 디바이스 픽셀로 옮겨 사각형 [왼쪽, 오른쪽) x [위, 아래) 밖이면 버린다. (스텐실에 사각형을 그려 자른 것과 화소까지 같다)
// - 틴트 알파가 -1 인 정점은 정점 색 쿼드(drawColoredQuads)다. 정점 색은 곱하지 않은 색 그대로, 틴트 빨강 칸에 전역 알파를 싣고 파티클 셰이더와 같은 식으로 셈한다.
// - 틴트 알파가 -2 이하인 정점은 거리장 글자다. 틴트 네 칸에 거리장이 담는 거리와 굵기, 부드러움을 싣는다. (DISTANCE_FIELD_FUNCTION_SOURCE)
//==============================================================================
function createBatchFragmentShaderSource(textureSlotCount) {
	let textureSampleSource = "";
	for (let slotIndex = 0; slotIndex < textureSlotCount; ++slotIndex) {
		let branchSource = `else if (fragmentTextureSlot == ${slotIndex})`;
		if (slotIndex === 0) {
			branchSource = `if (fragmentTextureSlot == ${slotIndex})`;
		}
		if (slotIndex > 0 && slotIndex === textureSlotCount - 1) {
			branchSource = "else";
		}
		textureSampleSource += `	${branchSource} {\n		textureColor = texture(mainTextureList[${slotIndex}], fragmentTextureCoordinate, textureLodBias);\n	}\n`;
	}
	return `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
in vec4 fragmentColor;
in vec4 fragmentTintColor;
flat in int fragmentTextureSlot;
flat in vec4 fragmentClipRect;
flat in float fragmentParticleAlpha;
uniform sampler2D mainTextureList[${textureSlotCount}];
uniform float textureLodBias;
uniform float framebufferHeight;
out vec4 outputColor;
${DISTANCE_FIELD_FUNCTION_SOURCE}
void main() {
	vec2 horizontalDelta = dFdx(fragmentTextureCoordinate);
	vec2 verticalDelta = dFdy(fragmentTextureCoordinate);
	vec2 devicePosition = vec2(gl_FragCoord.x, framebufferHeight - gl_FragCoord.y);
	if (devicePosition.x < fragmentClipRect.x || devicePosition.y < fragmentClipRect.y || devicePosition.x >= fragmentClipRect.z || devicePosition.y >= fragmentClipRect.w) {
		discard;
	}
	vec4 textureColor = vec4(0.0);
${textureSampleSource}	if (fragmentTintColor.a < -1.5) {
		outputColor = fragmentColor * calculateDistanceFieldCoverage(textureColor.a, fragmentTintColor, horizontalDelta, verticalDelta);
		return;
	}
	if (fragmentParticleAlpha >= 0.0) {
		float finalAlpha = textureColor.a * fragmentColor.a * fragmentParticleAlpha;
		vec3 finalColor = textureColor.rgb * fragmentColor.rgb * fragmentColor.a * fragmentParticleAlpha;
		outputColor = vec4(finalColor, finalAlpha);
		return;
	}
	vec3 tintedColor = mix(textureColor.rgb, fragmentTintColor.rgb * textureColor.a, fragmentTintColor.a);
	outputColor = vec4(tintedColor * fragmentColor.rgb, textureColor.a * fragmentColor.a);
}
`;
}

// 셰이더 섞기 함수. (고정 블렌딩으로 안 되는 블렌드 모드에서 그릴 영역 아래와 섞는다, 러스트 판과 같은 글)
// - backdropTexture 는 그리기 직전에 지금 프레임버퍼에서 그릴 영역만 떠 온 것이다. (프레임버퍼와 같은 크기와 형식, 프리멀티플라이드)
// - 공식은 W3C Compositing and Blending Level 1 (https://www.w3.org/TR/compositing-1/, 2024-03-21 후보 권고안) 그대로다.
//   10.1 분리 섞기: multiply = Cb x Cs, overlay = HardLight(Cs, Cb), darken = min, lighten = max, color-dodge, color-burn, hard-light, soft-light (D(Cb) 포함), difference, exclusion.
//   10.2 비분리 섞기: hue, saturation, color, luminosity. (Lum = 0.3 R + 0.59 G + 0.11 B, ClipColor, SetLum, Sat, SetSat)
//   섞은 색은 범위로 자른다. (10 장 "The result of the mixing formula must be clamped")
// - 6 장 일반식대로 Cs' = (1 - αb) x Cs + αb x B(Cb, Cs) 로 섞은 색을 (Cs' x αs, αs) 로 내보내고,
//   그 뒤 source-over 합성 co = cs' + cb x (1 - αs) 는 고정 블렌딩(ONE, ONE_MINUS_SRC_ALPHA)이 한다.
// - blendModeIndex 는 SHADER_BLEND_MODE_INDEX_TABLE 의 번호다. multiply 는 렌더 타겟에 그릴 때만 MULTIPLY_SHADER_BLEND_MODE_INDEX 로 섞는다.
const BLEND_FUNCTION_SOURCE = `uniform highp sampler2D backdropTexture;
uniform int blendModeIndex;

float blendColorDodge(float backdropValue, float sourceValue) {
	if (backdropValue == 0.0) {
		return 0.0;
	}
	if (sourceValue == 1.0) {
		return 1.0;
	}
	return min(1.0, backdropValue / (1.0 - sourceValue));
}

float blendColorBurn(float backdropValue, float sourceValue) {
	if (backdropValue == 1.0) {
		return 1.0;
	}
	if (sourceValue == 0.0) {
		return 0.0;
	}
	return 1.0 - min(1.0, (1.0 - backdropValue) / sourceValue);
}

float blendHardLight(float backdropValue, float sourceValue) {
	if (sourceValue <= 0.5) {
		return backdropValue * 2.0 * sourceValue;
	}
	float screenValue = 2.0 * sourceValue - 1.0;
	return backdropValue + screenValue - backdropValue * screenValue;
}

float blendSoftLight(float backdropValue, float sourceValue) {
	if (sourceValue <= 0.5) {
		return backdropValue - (1.0 - 2.0 * sourceValue) * backdropValue * (1.0 - backdropValue);
	}
	float darkenedValue = sqrt(backdropValue);
	if (backdropValue <= 0.25) {
		darkenedValue = ((16.0 * backdropValue - 12.0) * backdropValue + 4.0) * backdropValue;
	}
	return backdropValue + (2.0 * sourceValue - 1.0) * (darkenedValue - backdropValue);
}

float getLuminosity(vec3 color) {
	return 0.3 * color.r + 0.59 * color.g + 0.11 * color.b;
}

vec3 clipColor(vec3 color) {
	float luminosity = getLuminosity(color);
	float minimumValue = min(min(color.r, color.g), color.b);
	float maximumValue = max(max(color.r, color.g), color.b);
	vec3 clippedColor = color;
	if (minimumValue < 0.0) {
		clippedColor = luminosity + (clippedColor - luminosity) * luminosity / (luminosity - minimumValue);
	}
	if (maximumValue > 1.0) {
		clippedColor = luminosity + (clippedColor - luminosity) * (1.0 - luminosity) / (maximumValue - luminosity);
	}
	return clippedColor;
}

vec3 setLuminosity(vec3 color, float luminosity) {
	float luminosityDelta = luminosity - getLuminosity(color);
	return clipColor(color + luminosityDelta);
}

float getSaturation(vec3 color) {
	return max(max(color.r, color.g), color.b) - min(min(color.r, color.g), color.b);
}

vec3 setSaturation(vec3 color, float saturation) {
	float minimumValue = min(min(color.r, color.g), color.b);
	float maximumValue = max(max(color.r, color.g), color.b);
	if (maximumValue > minimumValue) {
		return (color - minimumValue) * saturation / (maximumValue - minimumValue);
	}
	return vec3(0.0);
}

vec3 blendColors(vec3 backdropColor, vec3 sourceColor) {
	if (blendModeIndex == 1) {
		return min(backdropColor, sourceColor);
	}
	if (blendModeIndex == 2) {
		return max(backdropColor, sourceColor);
	}
	if (blendModeIndex == 3) {
		return vec3(blendHardLight(sourceColor.r, backdropColor.r), blendHardLight(sourceColor.g, backdropColor.g), blendHardLight(sourceColor.b, backdropColor.b));
	}
	if (blendModeIndex == 4) {
		return vec3(blendColorDodge(backdropColor.r, sourceColor.r), blendColorDodge(backdropColor.g, sourceColor.g), blendColorDodge(backdropColor.b, sourceColor.b));
	}
	if (blendModeIndex == 5) {
		return vec3(blendColorBurn(backdropColor.r, sourceColor.r), blendColorBurn(backdropColor.g, sourceColor.g), blendColorBurn(backdropColor.b, sourceColor.b));
	}
	if (blendModeIndex == 6) {
		return vec3(blendHardLight(backdropColor.r, sourceColor.r), blendHardLight(backdropColor.g, sourceColor.g), blendHardLight(backdropColor.b, sourceColor.b));
	}
	if (blendModeIndex == 7) {
		return vec3(blendSoftLight(backdropColor.r, sourceColor.r), blendSoftLight(backdropColor.g, sourceColor.g), blendSoftLight(backdropColor.b, sourceColor.b));
	}
	if (blendModeIndex == 8) {
		return abs(backdropColor - sourceColor);
	}
	if (blendModeIndex == 9) {
		return backdropColor + sourceColor - 2.0 * backdropColor * sourceColor;
	}
	if (blendModeIndex == 10) {
		return setLuminosity(setSaturation(sourceColor, getSaturation(backdropColor)), getLuminosity(backdropColor));
	}
	if (blendModeIndex == 11) {
		return setLuminosity(setSaturation(backdropColor, getSaturation(sourceColor)), getLuminosity(backdropColor));
	}
	if (blendModeIndex == 12) {
		return setLuminosity(sourceColor, getLuminosity(backdropColor));
	}
	if (blendModeIndex == 13) {
		return setLuminosity(backdropColor, getLuminosity(sourceColor));
	}
	if (blendModeIndex == 14) {
		return backdropColor * sourceColor;
	}
	return sourceColor;
}

vec4 blendWithBackdrop(vec4 sourceColor) {
	vec4 backdropColor = texelFetch(backdropTexture, ivec2(gl_FragCoord.xy), 0);
	float sourceAlpha = clamp(sourceColor.a, 0.0, 1.0);
	float backdropAlpha = clamp(backdropColor.a, 0.0, 1.0);
	vec3 straightSourceColor = vec3(0.0);
	if (sourceAlpha > 0.0) {
		straightSourceColor = clamp(sourceColor.rgb / sourceAlpha, 0.0, 1.0);
	}
	vec3 straightBackdropColor = vec3(0.0);
	if (backdropAlpha > 0.0) {
		straightBackdropColor = clamp(backdropColor.rgb / backdropAlpha, 0.0, 1.0);
	}
	vec3 mixedColor = clamp(blendColors(straightBackdropColor, straightSourceColor), 0.0, 1.0);
	vec3 blendedColor = (1.0 - backdropAlpha) * straightSourceColor + backdropAlpha * mixedColor;
	return vec4(blendedColor * sourceAlpha, sourceAlpha);
}
`;

// 셰이더 섞기 프래그먼트 셰이더. (기본 셰이더와 같은 색 셈 뒤 그릴 영역 아래와 섞는다)
const BLEND_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
uniform sampler2D mainTexture;
uniform vec4 mainColor;
uniform vec4 tintColor;
uniform float globalAlpha;
uniform float textureLodBias;
out vec4 outputColor;
${DISTANCE_FIELD_FUNCTION_SOURCE}
${BLEND_FUNCTION_SOURCE}
void main() {
	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate, textureLodBias);
	vec2 horizontalDelta = dFdx(fragmentTextureCoordinate);
	vec2 verticalDelta = dFdy(fragmentTextureCoordinate);
	vec3 tintedColor = mix(textureColor.rgb, tintColor.rgb * textureColor.a, tintColor.a);
	if (tintColor.a < -1.5) {
		textureColor = vec4(calculateDistanceFieldCoverage(textureColor.a, tintColor, horizontalDelta, verticalDelta));
		tintedColor = textureColor.rgb;
	}
	float finalAlpha = textureColor.a * mainColor.a * globalAlpha;
	vec3 finalColor = tintedColor * mainColor.rgb * mainColor.a * globalAlpha;
	outputColor = blendWithBackdrop(vec4(finalColor, finalAlpha));
}
`;

// 파티클 셰이더 섞기 프래그먼트 셰이더. (파티클 셰이더와 같은 색 셈 뒤 그릴 영역 아래와 섞는다)
const PARTICLE_BLEND_FRAGMENTSHADER_SOURCE = `#version 300 es
precision highp float;
in vec2 fragmentTextureCoordinate;
in vec4 fragmentColor;
uniform sampler2D mainTexture;
uniform float globalAlpha;
uniform float textureLodBias;
out vec4 outputColor;
${BLEND_FUNCTION_SOURCE}
void main() {
	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate, textureLodBias);
	float finalAlpha = textureColor.a * fragmentColor.a * globalAlpha;
	vec3 finalColor = textureColor.rgb * fragmentColor.rgb * fragmentColor.a * globalAlpha;
	outputColor = blendWithBackdrop(vec4(finalColor, finalAlpha));
}
`;

// 셰이더로 섞는 블렌드 모드와 그 번호. (BLEND_FUNCTION_SOURCE 의 blendModeIndex, 0 은 고정 블렌딩)
// - darken, lighten 도 셰이더로 섞는다. blendEquation MIN / MAX 는 계수 없이 min(cs, cb), max(cs, cb) 를 내는데,
//   W3C 식을 프리멀티플라이드로 풀면 darken 은 cs + cb - max(cs x αb, cb x αs), lighten 은 cs + cb - min(cs x αb, cb x αs) 라서 소스나 바탕이 반투명이면 같지 않다.
//   (불투명한 바탕 cb = 0.2 에 검정을 알파 0.5 로 그리면 W3C darken 은 0.1, MIN 은 0. 흰색을 알파 0.5 로 그리면 W3C lighten 은 0.6, MAX 는 0.5)
const SHADER_BLEND_MODE_INDEX_TABLE = new Map([
	["darken", 1],
	["lighten", 2],
	["overlay", 3],
	["color-dodge", 4],
	["color-burn", 5],
	["hard-light", 6],
	["soft-light", 7],
	["difference", 8],
	["exclusion", 9],
	["hue", 10],
	["saturation", 11],
	["color", 12],
	["luminosity", 13],
]);

// multiply 를 셰이더로 섞을 때의 번호. (BLEND_FUNCTION_SOURCE 의 blendModeIndex)
// - multiply 는 고정 블렌딩(DST_COLOR, ONE_MINUS_SRC_ALPHA)이 바탕이 불투명할 때만 W3C 식과 같다. 바탕 알파가 1 보다 작으면 cs x (1 - αb) 항이 빠지고
//   알파가 바탕 알파로 남는다. 기본 프레임버퍼(alpha: false)는 바탕 알파가 늘 1 이라 고정 블렌딩으로 그리고, 렌더 타겟에 그릴 때만 이 번호로 셰이더로 섞는다.
const MULTIPLY_SHADER_BLEND_MODE_INDEX = 14;

// 덧그림 칸을 비우는 색. (투명한 검정)
const TRANSPARENT_CLEAR_VALUE_LIST = new Float32Array([0, 0, 0, 0]);
const ZERO_STENCIL_VALUE_LIST = new System.Int32Array([0]); // 스텐실을 비울 값.

// 셰이더 섞기로 파티클을 그릴 때 한 번에 그리는 쿼드 수 상한. (서로 겹치지 않는 쿼드끼리 한 번 떠 와 함께 그린다, 겹침을 따질 때 견주는 수)
const SHADER_BLEND_PARTICLE_GROUP_CAPACITY = 32;

const FLOATS_PER_VERTEX = 4;
const PARTICLE_FLOATS_PER_VERTEX = 8; // x, y, u, v, r, g, b, a
const PARTICLE_VERTEX_CAPACITY = 8192;
const BATCH_FLOATS_PER_VERTEX = 14; // x, y, u, v, r, g, b, a, tintR, tintG, tintB, tintA, textureSlot, clipSlot
const GEOMETRY_COMMAND_SPRITE = 0; // 기하 캐시 명령: 스크래치 정점을 묶음에 넣은 것. (지역 정점, 색, 틴트)
const GEOMETRY_COMMAND_TEXT = 1; // 기하 캐시 명령: 글 배치 엔트리를 그린 것. (엔트리, 자리, 색, 정렬)
const GEOMETRY_COPY_LOOP_VERTEX_COUNT = 12; // 기하 캐시가 이 수 이하의 정점은 하나씩, 넘으면 TypedArray.set 으로 옮긴다. (사각형 둘까지)
const BATCH_VERTEX_CAPACITY = 6 * 8192; // 한 묶음의 정점 수 한도, 사각형 8192 개. (러스트 판과 같은 값)
const BATCH_INITIAL_VERTEX_CAPACITY = 6 * 512; // 묶음 배열을 처음 지을 때의 정점 수, 사각형 512 개. (모자라면 한도까지 두 배씩 늘린다)
const BATCH_RETAINED_FLUSH_CAPACITY = 32; // 묶음을 GPU 버퍼에 남겨 두는 프레임당 그리기 차례 수. (넘는 차례는 남기지 않고 늘 올린다)
const BATCH_RETAINED_MERGE_GAP_VERTEX_COUNT = 256; // 남긴 묶음에서 바뀐 범위 사이가 이 정점 수 이하면 한 범위로 합쳐 올린다.
const BATCH_RETAINED_RANGE_LIMIT = 4; // 남긴 묶음 하나를 고쳐 올리는 bufferSubData 수 한도. (넘으면 첫 범위부터 끝 범위까지 한 번에 올린다)

// 스크래치 버텍스 버퍼 용량. (버텍스 수)
const VERTEX_CAPACITY = 4096;

// 라운드 사각형의 코너 아크 분할 수. (화면에서 반지름이 작은 모서리, 큰 모서리는 readCornerSegmentCount 가 늘린다)
const CORNER_SEGMENT_COUNT = 8;
const CORNER_MAXIMUM_SEGMENT_COUNT = 64; // 코너 아크 분할 수 한도.
const CORNER_SEGMENT_TOLERANCE = 0.15; // 코너 아크의 현과 호 사이에 받아들이는 가장 먼 거리. (화면 픽셀, 이보다 벌어지면 더 나눈다)

// 폴리라인에서 이 거리(제곱)보다 가까운 이웃 점은 한 점으로 본다. (라운드 사각형의 이웃 모서리가 맞닿을 때의 셈 오차)
const POLYLINE_MINIMUM_SQUARED_DISTANCE = 1e-12;

// 라운드 사각형 경로의 점 수. (코너 4개, 코너마다 분할 수 + 1)
const ROUND_RECT_POSITION_COUNT = 4 * (CORNER_SEGMENT_COUNT + 1);
const ROUND_RECT_MAXIMUM_POSITION_COUNT = 4 * (CORNER_MAXIMUM_SEGMENT_COUNT + 1);

// 라운드 사각형 경로의 점마다 단위 원의 cos / sin. (우상 → 우하 → 좌하 → 좌상 코너, 각도가 늘 같으므로 처음에 한 번만 구한다)
const ROUND_RECT_COSINE_TABLE = new System.Float64Array(ROUND_RECT_POSITION_COUNT);
const ROUND_RECT_SINE_TABLE = new System.Float64Array(ROUND_RECT_POSITION_COUNT);
const ROUND_RECT_CORNER_START_RADIAN_LIST = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
for (let cornerIndex = 0; cornerIndex < 4; ++cornerIndex) {
	const startRadian = ROUND_RECT_CORNER_START_RADIAN_LIST[cornerIndex];
	for (let segmentIndex = 0; segmentIndex <= CORNER_SEGMENT_COUNT; ++segmentIndex) {
		const positionIndex = cornerIndex * (CORNER_SEGMENT_COUNT + 1) + segmentIndex;
		const radian = startRadian + (Math.PI / 2) * (segmentIndex / CORNER_SEGMENT_COUNT);
		ROUND_RECT_COSINE_TABLE[positionIndex] = Math.cos(radian);
		ROUND_RECT_SINE_TABLE[positionIndex] = Math.sin(radian);
	}
}

//==============================================================================
// 라운드 사각형 코너 아크의 분할 수. (현과 호 사이가 CORNER_SEGMENT_TOLERANCE 픽셀을 넘지 않게, 8 ~ 64)
// - 화면에서 반지름이 31 픽셀쯤까지는 8 이라 작은 모서리는 늘 같은 점이다.
//==============================================================================
/**
 * @param { number } deviceRadius 화면에서의 모서리 반지름. (픽셀)
 * @returns { number } 분할 수.
 */
function readCornerSegmentCount(deviceRadius) {
	if (!(deviceRadius > CORNER_SEGMENT_TOLERANCE)) {
		return CORNER_SEGMENT_COUNT;
	}
	const halfStepRadian = Math.acos(1 - CORNER_SEGMENT_TOLERANCE / deviceRadius);
	const segmentCount = Math.ceil((Math.PI / 4) / halfStepRadian);
	return Math.min(Math.max(segmentCount, CORNER_SEGMENT_COUNT), CORNER_MAXIMUM_SEGMENT_COUNT);
}

// drawPolyline 이 선마다 고쳐 쓰는 정점 짓기.
const POLYLINE_STROKE = new PolylineStroke();

//==============================================================================
// 폴리라인의 두 점이 한 점으로 볼 만큼 가까운지.
//==============================================================================
/**
 * @param { Vector2 } firstPosition 점.
 * @param { Vector2 } secondPosition 견줄 점.
 * @returns { boolean } 가까우면 참.
 */
function isNearPosition(firstPosition, secondPosition) {
	const deltaX = secondPosition.x - firstPosition.x;
	const deltaY = secondPosition.y - firstPosition.y;
	return deltaX * deltaX + deltaY * deltaY <= POLYLINE_MINIMUM_SQUARED_DISTANCE;
}

//==============================================================================
// 폴리라인에서 겹친 이웃 점을 하나로 줄인 목록. (겹친 점이 없으면 받은 목록 그대로)
//==============================================================================
/**
 * @param { Vector2[] } positions 선이 지날 점 목록.
 * @param { boolean } isClosed 참이면 마지막 점과 첫 점이 겹칠 때 마지막 점도 뺀다.
 * @returns { Vector2[] } 이웃한 점이 모두 떨어진 목록.
 */
function compactPolylinePositions(positions, isClosed) {
	const positionCount = positions.length;
	let isNearFound = isClosed && isNearPosition(positions[positionCount - 1], positions[0]);
	for (let positionIndex = 1; positionIndex < positionCount && !isNearFound; ++positionIndex) {
		isNearFound = isNearPosition(positions[positionIndex - 1], positions[positionIndex]);
	}
	if (!isNearFound) {
		return positions;
	}
	const points = [positions[0]];
	for (let positionIndex = 1; positionIndex < positionCount; ++positionIndex) {
		if (!isNearPosition(points[points.length - 1], positions[positionIndex])) {
			points.push(positions[positionIndex]);
		}
	}
	while (isClosed && points.length > 1 && isNearPosition(points[points.length - 1], points[0])) {
		points.pop();
	}
	return points;
}

//==============================================================================
// 나인 슬라이스 테두리의 그릴 두께. (그림의 두께에 배율을 곱한 값)
// - 곱한 값을 32 비트 소수로 줄인다. 정수인 판 자리에 더하고 빼도 셈 오차가 없어, 이웃한 조각의 경계가 어떤 배율에서도 정확히 같은 수가 된다.
// - 배율이 1 이면 받은 두께 그대로다.
//==============================================================================
/**
 * @param { number } thickness 그림에서의 테두리 두께. (픽셀)
 * @param { number } nineSliceScale 테두리 배율.
 * @returns { number } 그릴 두께.
 */
function scaleNineSliceThickness(thickness, nineSliceScale) {
	if (nineSliceScale === 1) {
		return thickness;
	}
	return System.Math.fround(thickness * nineSliceScale);
}

// 라운드 사각형 경로 좌표를 적어 두고 고쳐 쓰는 칸. (x, y 차례)
const ROUND_RECT_POSITION_DATA = new System.Float64Array(ROUND_RECT_MAXIMUM_POSITION_COUNT * 2);
let roundRectPositionCount = 0; // ROUND_RECT_POSITION_DATA 에 마지막으로 적은 점 수.
// 둥근 흐림 판 가리기의 덮임이 0 이 되는 화소 거리. (덮임 1 - smoothstep(-0.75, 0.75, 거리), 이 거리 이상인 화소는 깔지 않는다)
const BACKDROP_BLUR_COVERAGE_EDGE_DISTANCE = 0.75;
// 둥근 흐림 판을 떠 온 바탕과 섞어 까는 섞기 모드와 그 번호. (BackdropBlurRenderer.blendRoundRect, 바탕 쪽 계수가 0 이나 원본 알파인 다섯, 그림이 덮은 자리만 바꾼다)
const BACKDROP_BLUR_COVERAGE_BLEND_MODE_INDEX_TABLE = new System.Map([["source-in", 1], ["destination-in", 2], ["copy", 3], ["source-out", 4], ["destination-atop", 5]]);
// findRoundRectCoveredSpan 이 고쳐 쓰는 교차 구간.
const ROUND_RECT_SPAN_INTERVAL_LIST = new System.Float64Array(2);

// 선형 그러데이션 판의 점 수 한도. (둥근 사각형의 점에 색 멈춤 선 둘로 자를 때 늘어나는 둘을 더한 것)
const GRADIENT_POLYGON_CAPACITY = ROUND_RECT_MAXIMUM_POSITION_COUNT + 2;
// 선형 그러데이션 판과 자른 띠를 적어 두고 고쳐 쓰는 칸. (점마다 x, y, 그러데이션 자리)
const GRADIENT_SOURCE_POLYGON_DATA = new System.Float64Array(GRADIENT_POLYGON_CAPACITY * 3);
const GRADIENT_LOWER_POLYGON_DATA = new System.Float64Array(GRADIENT_POLYGON_CAPACITY * 3);
const GRADIENT_BAND_POLYGON_DATA = new System.Float64Array(GRADIENT_POLYGON_CAPACITY * 3);
// 선형 그러데이션 판을 한 번에 그리는 정점 수 한도. (차면 그때까지 적은 것을 그리고 이어 적는다, 러스트 판과 같은 값)
const GRADIENT_VERTEX_CHUNK = 6 * 256;
// 그러데이션 자리가 판 끝과 이만큼 안에서 같으면 그 쪽은 자르지 않는다. (셈의 오차로 너비 0 의 조각을 짓지 않게)
const GRADIENT_OFFSET_EPSILON = 1e-9;

// 텍스트 베이크 스케일 상한. (과도한 확대 굽기 방지)
const MAXIMUM_TEXT_BAKE_SCALE = 8;
const DEFAULT_TEXT_BAKE_SCALE_STEP = 0.25;

// 오른쪽에서 왼쪽으로 쓰는 글자. (히브리, 아랍, 시리아, 타나, 은코, 사마리아, 만다 문자와 표시형, 보조 평면의 오른쪽에서 왼쪽 문자)
const RIGHT_TO_LEFT_CHARACTER_PATTERN = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
// 방향이 강한 글자. (글자 갈래의 문자, 방향 표시 문자 LRM / RLM / ALM)
const STRONG_DIRECTION_CHARACTER_PATTERN = /[\p{L}\u200E\u200F\u061C]/u;


//==============================================================================
// 볼록 다각형을 그러데이션 자리의 한쪽만 남기고 자르기. (Sutherland-Hodgman, 점마다 x, y, 그러데이션 자리)
// - 자른 변 위의 새 점은 자리를 경계 값 그대로 둔다. (띠 끝의 색이 멈춤 색과 같게)
//==============================================================================
/**
 * @param { Float64Array } sourceData 자를 다각형. (점마다 x, y, 자리)
 * @param { number } sourceCount 자를 다각형의 점 수.
 * @param { Float64Array } targetData 자른 다각형을 적을 칸. (점이 sourceCount + 1 개까지 들어가야 한다)
 * @param { number } bound 자르는 자리.
 * @param { boolean } isKeepingAbove 참이면 자리가 bound 이상인 쪽, 거짓이면 이하인 쪽을 남긴다.
 * @returns { number } 자른 다각형의 점 수.
 */
function clipGradientPolygon(sourceData, sourceCount, targetData, bound, isKeepingAbove) {
	let targetCount = 0;
	for (let pointIndex = 0; pointIndex < sourceCount; ++pointIndex) {
		let nextIndex = pointIndex + 1;
		if (nextIndex === sourceCount) {
			nextIndex = 0;
		}
		const currentX = sourceData[pointIndex * 3];
		const currentY = sourceData[pointIndex * 3 + 1];
		const currentOffset = sourceData[pointIndex * 3 + 2];
		const nextX = sourceData[nextIndex * 3];
		const nextY = sourceData[nextIndex * 3 + 1];
		const nextOffset = sourceData[nextIndex * 3 + 2];
		const isCurrentInside = isKeepingAbove ? currentOffset >= bound : currentOffset <= bound;
		const isNextInside = isKeepingAbove ? nextOffset >= bound : nextOffset <= bound;
		if (isCurrentInside) {
			targetData[targetCount * 3] = currentX;
			targetData[targetCount * 3 + 1] = currentY;
			targetData[targetCount * 3 + 2] = currentOffset;
			targetCount += 1;
		}
		if (isCurrentInside !== isNextInside) {
			const ratio = (bound - currentOffset) / (nextOffset - currentOffset);
			targetData[targetCount * 3] = currentX + (nextX - currentX) * ratio;
			targetData[targetCount * 3 + 1] = currentY + (nextY - currentY) * ratio;
			targetData[targetCount * 3 + 2] = bound;
			targetCount += 1;
		}
	}
	return targetCount;
}


//==============================================================================
// 적어 둔 그러데이션 정점 그리기. (정점 수를 쿼드 단위인 6 의 배수로 채워 drawColoredQuads 로 넘긴다)
// - 삼각형 하나가 남으면 마지막 점을 세 번 적은 넓이 0 의 삼각형을 붙인다. (셰이더 섞기 모드는 6 개씩 묶어 아래를 떠 온다)
//==============================================================================
/**
 * @param { Graphic } graphic 그릴 그래픽.
 * @param { Float32Array } vertexData getParticleVertexData 로 받은 정점 칸.
 * @param { number } vertexCount 적은 정점 수. (3 의 배수)
 * @param { WebGLTexture } whiteTexture 흰 텍스처.
 */
function drawGradientVertices(graphic, vertexData, vertexCount, whiteTexture) {
	if (vertexCount <= 0) {
		return;
	}
	let paddedVertexCount = vertexCount;
	if (paddedVertexCount % 6 !== 0) {
		const lastOffset = (vertexCount - 1) * PARTICLE_FLOATS_PER_VERTEX;
		for (let paddingIndex = 0; paddingIndex < 3; ++paddingIndex) {
			const targetOffset = paddedVertexCount * PARTICLE_FLOATS_PER_VERTEX;
			for (let floatIndex = 0; floatIndex < PARTICLE_FLOATS_PER_VERTEX; ++floatIndex) {
				vertexData[targetOffset + floatIndex] = vertexData[lastOffset + floatIndex];
			}
			paddedVertexCount += 1;
		}
	}
	graphic.drawColoredQuads(paddedVertexCount, whiteTexture);
}


//==============================================================================
// 글자를 그리는 방식. (Graphic.setTextRenderMode, Text.setTextRenderMode, UILabel.setTextRenderMode 의 값)
// - bitmap 은 화면 배율로 구운 글자 그림을 그대로 찍는다. 운영체제의 글자 다듬기(힌팅, 번짐)가 든 꼴이라 브라우저 글자와 같다.
// - distanceField 는 글자 윤곽까지의 거리를 구워 두고 셰이더가 화면 화소 기준으로 가장자리를 세운다. (유니티 TextMeshPro 와 같은 방식)
//   배율, 회전, 소수 자리에 상관없이 가장자리가 화소 하나 폭으로 또렷하고, 크기가 움직이는 글자도 다시 굽는 일이 적다.
//==============================================================================
export const TextRenderMode = System.Object.freeze({
	inherit: "inherit", // 물려받기. (글자 컴포넌트의 처음 값, 그리는 때의 Graphic 방식을 따른다. Graphic 에 주면 바꾸지 않는다)
	bitmap: "bitmap", // 구운 글자 그림. (Graphic 의 처음 값)
	distanceField: "distanceField", // 거리장.
});


//==============================================================================
// 글의 첫 강한 방향. ("ltr" 또는 "rtl", 글자 갈래 문자와 LRM, RLM, ALM 가운데 처음 것, 없으면 "ltr". setTextDirection("auto") 가 쓴다)
//==============================================================================
/**
 * @param { string } text 볼 글. (비었으면 "ltr")
 * @returns { string } "ltr" 또는 "rtl".
 */
export function detectTextDirection(text) {
	if (!text) {
		return "ltr";
	}
	for (const character of text) {
		if (!STRONG_DIRECTION_CHARACTER_PATTERN.test(character)) {
			continue;
		}
		if (character === "\u200E") {
			return "ltr";
		}
		const isRightToLeft = RIGHT_TO_LEFT_CHARACTER_PATTERN.test(character) || character === "\u200F" || character === "\u061C";
		return isRightToLeft ? "rtl" : "ltr";
	}
	return "ltr";
}


//==============================================================================
// 색상 값을 Color 인스턴스로 변환.
// - Color / "#rrggbb(aa)" / "rgb(a)(...)" 지원. 그 외는 흰색.
//==============================================================================
/**
 * @param { Color | string } colorValue
 * @returns { Color }
 */
function parseColorValue(colorValue) {
	if (colorValue instanceof Color) {
		return colorValue.clone();
	}
	if (typeof colorValue === "string") {
		// 같은 문자열은 풀어 둔 색을 나눠 쓴다. (Graphic 은 받은 색을 고치지 않는다)
		return Color.fromCache(colorValue);
	}
	return Color.white();
}


//==============================================================================
// 빈 기하 캐시 만들기. (Graphic.drawComponent 가 컴포넌트마다 하나 둔다)
//==============================================================================
/**
 * @returns { object } 기하 캐시.
 */
function createGeometryCache() {
	return {
		key: new GeometryKey(),
		isValid: false,
		isBroken: false,
		isTranslatable: true,
		isWorldVertexStale: false,
		generation: -1,
		matrixA: 0,
		matrixB: 0,
		matrixC: 0,
		matrixD: 0,
		matrixE: 0,
		matrixF: 0,
		globalAlpha: 0,
		blendMode: "",
		textDirection: "",
		textRenderMode: "",
		textWeight: 0,
		textSoftness: 0,
		isTextBakeScaleMoving: false,
		hasTint: false,
		tintRed: 0,
		tintGreen: 0,
		tintBlue: 0,
		tintAlpha: 0,
		commandList: [],
		commandCount: 0,
		endFillColor: null,
		endStrokeColor: null,
		endImageTintColor: null,
		endFontString: "",
		endTextAlign: "",
		endTextBaseline: "",
		endTextDirection: "",
		endTextRenderMode: "",
		endTextWeight: 0,
		endTextSoftness: 0,
	};
}

//==============================================================================
// 기하 캐시의 다음 명령 칸 받기. (지난번 칸을 다시 쓴다)
//==============================================================================
/**
 * @param { object } geometryCache 명령을 더할 캐시.
 * @param { number } commandType GEOMETRY_COMMAND_SPRITE 또는 GEOMETRY_COMMAND_TEXT.
 * @returns { object } 명령.
 */
function acquireGeometryCommand(geometryCache, commandType) {
	const commandList = geometryCache.commandList;
	const commandIndex = geometryCache.commandCount;
	let geometryCommand = commandList[commandIndex];
	if (geometryCommand === undefined) {
		geometryCommand = {
			type: commandType,
			texture: null,
			vertexCount: 0,
			localVertexData: null,
			linearPositionData: null,
			isLinearPositionValid: false,
			color: null,
			tintColor: null,
			entry: null,
			positionX: 0,
			positionY: 0,
			textDirection: "",
			textAlign: "",
			textBaseline: "",
			textWeight: 0,
			textSoftness: 0,
			subAppendList: [],
			subAppendCount: 0,
			atlasEntry: null,
		};
		commandList.push(geometryCommand);
	}
	geometryCommand.type = commandType;
	geometryCommand.entry = null;
	geometryCommand.atlasEntry = null;
	geometryCommand.subAppendCount = 0;
	geometryCache.commandCount = commandIndex + 1;
	return geometryCommand;
}

//==============================================================================
// 기하 캐시 열쇠. (Component.writeGeometryKey 가 그리기 입력을 적는 곳)
// - add 로 적은 값을 지난번에 적은 값과 차례대로 === 로 견준다. 하나라도 다르거나 수가 다르면 바뀐 것으로 본다.
// - 견주며 바로 덮어 적으므로 프레임마다 배열을 새로 만들지 않는다.
//==============================================================================
/**
 * @example <caption>그리기 입력을 적고 바뀌었는지 보기</caption>
 * import { GeometryKey } from "./build/vanilla.js";
 *
 * const geometryKey = new GeometryKey();
 * geometryKey.begin();
 * geometryKey.add(10);
 * geometryKey.add("#ff0000");
 * console.log(geometryKey.end());
 * geometryKey.begin();
 * geometryKey.add(10);
 * geometryKey.add("#ff0000");
 * console.log(geometryKey.end());
 * geometryKey.begin();
 * geometryKey.add(12);
 * geometryKey.add("#ff0000");
 * console.log(geometryKey.end());
 */
export class GeometryKey extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array } */ #valueList; // 지난번에 적은 값.
	/** @private @type { number } */ #valueCount; // 이번에 적은 값 수.
	/** @private @type { boolean } */ #isChanged; // 이번에 적은 값이 지난번과 다른지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.#valueList = [];
		this.#valueCount = 0;
		this.#isChanged = true;
	}

	//==============================================================================
	// 적기 시작. (Graphic 이 writeGeometryKey 앞에 부른다)
	//==============================================================================
	begin() {
		this.#valueCount = 0;
		this.#isChanged = false;
	}

	//==============================================================================
	// 값 하나 적기. (숫자, 문자열, 참거짓, 객체 참조, null)
	//==============================================================================
	/**
	 * @param { * } value 그리기가 읽는 값. (객체는 참조로 견주므로, 안의 값이 바뀔 수 있는 Color 같은 것은 칸을 따로 적는다, 렌더 타깃 그림은 지금 텍스처도 함께 적는다)
	 */
	add(value) {
		if (typeof value === "object" && value instanceof RenderTargetImage) {
			// 같은 그림이라도 타깃을 다시 지으면 텍스처가 바뀐다.
			this.add(value.getTexture());
		}
		const valueIndex = this.#valueCount;
		const valueList = this.#valueList;
		if (valueIndex >= valueList.length) {
			valueList.push(value);
			this.#isChanged = true;
		}
		else if (valueList[valueIndex] !== value) {
			valueList[valueIndex] = value;
			this.#isChanged = true;
		}
		this.#valueCount = valueIndex + 1;
	}

	//==============================================================================
	// 적기 끝. (지난번과 같으면 true)
	//==============================================================================
	/**
	 * @returns { boolean } 이번에 적은 값이 지난번과 모두 같으면 참. (처음 적은 때는 거짓)
	 */
	end() {
		const valueList = this.#valueList;
		if (valueList.length !== this.#valueCount) {
			valueList.length = this.#valueCount;
			this.#isChanged = true;
		}
		return !this.#isChanged;
	}
}

//==============================================================================
// 그래픽.
// - Canvas 의 WebGL2 렌더링 컨텍스트를 통해 출력하는 렌더러.
// - Canvas2D 시절의 좌표계(좌상 원점, 픽셀 단위)와 상태 모델(변환/알파 스택)을
//   그대로 재현한다. 모든 드로우는 drawVertices() 한 지점으로 수렴한다.
//==============================================================================
/**
 * @example <caption>씬의 draw 에서 도형과 글 그리기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	draw(graphic) {
 * 		super.draw(graphic);
 * 		graphic.setFillColor("#203040");
 * 		graphic.drawRoundRect(Rect.create(40, 40, 260, 160), 16);
 * 		graphic.setStrokeColor("#ffcc00");
 * 		graphic.drawStrokeCircle(Vector2.create(460, 120), 60, 4);
 * 		graphic.setFillColor("#ffffff");
 * 		graphic.setFontString("24px sans-serif");
 * 		graphic.setTextAlign("center");
 * 		graphic.setTextBaseline("middle");
 * 		graphic.drawFillText("Graphic", 170, 120);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class Graphic extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { HTMLCanvasElement } */ #canvas;
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { boolean } */ #isForceGizmosVisible;
	/** @private @type { boolean } */ #isImageSmoothingEnabled;
	/** @private @type { boolean } */ #isImageMipmapEnabled;
	/** @private @type { number } */ #imageMipmapBias;
	/** @private @type { boolean } */ #isDynamicAtlasEnabled;
	/** @private @type { number } */ #dynamicAtlasPageSize;
	/** @private @type { number } */ #dynamicAtlasMaximumImageSize;
	/** @private @type { DynamicAtlas | null } */ #dynamicAtlas; // 실행 중 아틀라스. (켜고 처음 모을 때 짓는다)
	/** @private @type { object | null } */ #dynamicAtlasDrawEntry; // 지금 그리는 그림의 아틀라스 자리. (기하 캐시가 다시 그릴 때 쓴 것으로 적으려고 함께 적는다)
	/** @private @type { string } */ #imageSmoothingQuality;
	/** @private @type { boolean } */ #isContextLost; // WebGL 컨텍스트를 잃은 동안 참. (webglcontextlost 로 세우고 되살려 다시 지은 뒤 내린다, 엔진이 이 동안 그리지 않는다)
	/** @private @type { ((event: string) => void) | null } */ #contextEventCallback; // 잃음과 되살림을 알리는 함수. (엔진이 건다, "lost" 와 "restored")
	/** @private @type { GpuMemoryTracker | null } */ #gpuMemoryTracker; // GPU 메모리 셈. (텍스처, 렌더버퍼, 버퍼, 켜기 전에는 null 이라 GL 짓기 호출을 가로채지 않는다)
	/** @private @type { FrameProfiler | null } */ #frameProfiler; // 프레임 프로파일러. (꺼져 있으면 null, 켜고 끄기는 엔진이 다음 프레임 첫머리에 건다)
	/** @private @type { boolean } */ #isFrameProfilerRequested; // 프레임 프로파일러를 켜 달라고 했는지. (setFrameProfilerEnabled)
	/** @private @type { ShaderProgram } */ #shaderProgram;
	/** @private @type { Map<string, ShaderProgram | null> } */ #resolvedShaderProgramTable = new System.Map(); // resolveShaderProgram 이 담아 둔 프로그램. ("묶음\u0000이름" → 프로그램, 실패는 null)
	/** @private @type { ShaderProgram | null } */ #shaderProgramOverride; // 드로우에 잠시 바꿔 끼우는 프로그램. (ShaderSprite 등)
	/** @private @type { WebGLVertexArrayObject } */ #vertexArray;
	/** @private @type { WebGLBuffer } */ #vertexBuffer;
	/** @private @type { Float32Array } */ #vertexData;
	/** @private @type { WebGLTexture } */ #whiteTexture;
	/** @private @type { ShaderProgram | null } */ #particleShaderProgram; // 파티클 배치 전용. (지연 생성)
	/** @private @type { WebGLVertexArrayObject | null } */ #particleVertexArray;
	/** @private @type { WebGLBuffer | null } */ #particleVertexBuffer;
	/** @private @type { Float32Array | null } */ #particleVertexData;
	/** @private @type { WebGLTexture | null } */ #softDiscTexture; // 부드러운 원 스프라이트. (지연 생성)
	/** @private @type { boolean } */ #isBatchingEnabled; // 같은 텍스처의 연이은 드로우를 한 번에 그릴지.
	/** @private @type { ShaderProgram | null } */ #batchShaderProgram; // 묶어 그리기 전용. (지연 생성)
	/** @private @type { WebGLVertexArrayObject | null } */ #batchVertexArray;
	/** @private @type { WebGLBuffer | null } */ #batchVertexBuffer;
	/** @private @type { Float32Array | null } */ #batchVertexData;
	/** @private @type { number } */ #batchVertexCount; // 쌓여서 아직 그리지 않은 정점 수.
	/** @private @type { boolean } */ #isBatchFlushScheduled; // 이 작업이 끝날 때 남은 묶음을 그리는 마이크로태스크를 걸었는지.
	/** @private @type { function(): void } */ #scheduledBatchFlush; // 걸어 둔 마이크로태스크가 부르는 함수.
	/** @private @type { (WebGLTexture | null)[] } */ #batchTextureList; // 쌓인 정점이 쓰는 텍스처. (칸 번호 차례)
	/** @private @type { number } */ #batchTextureCount; // 쌓인 정점이 쓰는 텍스처 수.
	/** @private @type { number } */ #batchTextureSlotCount; // 텍스처 칸 수. (기기의 MAX_TEXTURE_IMAGE_UNITS 와 BATCH_TEXTURE_SLOT_LIMIT 가운데 작은 것)
	/** @private @type { Float32Array | null } */ #batchClipRectData; // 자르기 사각형 표. (칸마다 왼쪽, 위, 오른쪽, 아래 디바이스 픽셀)
	/** @private @type { number } */ #batchClipRectCount; // 표에 적은 칸 수. (0 번 자르지 않는 칸 포함)
	/** @private @type { number } */ #batchGeneration; // 묶음을 그릴 때마다 늘어나는 번호. (자르기 칸 번호가 지금 묶음 것인지 견준다)
	/** @private @type { Float32Array } */ #uploadedBatchProjectionMatrixArray; // 묶음 셰이더에 마지막으로 올린 투영 행렬.
	/** @private @type { number } */ #uploadedBatchFramebufferHeight; // 묶음 셰이더에 마지막으로 올린 드로잉 버퍼의 높이. (투영 행렬과 함께 모르면 -1)
	/** @private @type { Float32Array | null } */ #uploadedBatchClipRectData; // 묶음 셰이더에 마지막으로 올린 자르기 사각형 표.
	/** @private @type { number } */ #uploadedBatchClipRectCount; // 올린 칸 수. (모르면 0)
	/** @private @type { boolean } */ #isShaderClipActive; // 축에 맞는 자르기(셰이더로 자르기)가 걸렸는지.
	/** @private @type { Float32Array } */ #shaderClipRect; // 걸린 셰이더 자르기를 모두 겹친 사각형. (디바이스 픽셀, 왼쪽, 위, 오른쪽, 아래)
	/** @private @type { number } */ #shaderClipSlot; // 지금 셰이더 자르기의 표 칸 번호. (#shaderClipSlotGeneration 이 지금 묶음이 아니면 다시 적는다)
	/** @private @type { number } */ #shaderClipSlotGeneration;
	/** @private @type { number } */ #stencilClipDepth; // 스텐실에 적은 자르기 수. (돌아간 자르기, 둥근 자르기)
	/** @private @type { boolean } */ #isClipScissorEnabled; // 묶지 않는 그리기에 셰이더 자르기를 가위로 걸어 두었는지.
	/** @private @type { number } */ #framebufferSampleState; // 기본 프레임버퍼가 멀티샘플인지. (-1 모름, 0 아님, 1 멀티샘플)
	/** @private @type { ImageTextureCache } */ #imageTextureCache;
	/** @private @type { TextStringTextureCache } */ #textStringTextureCache;
	/** @private @type { TransformMatrix } */ #transformMatrix;
	/** @private @type { object[] } */ #stateStack;
	/** @private @type { object[] } */ #stateSnapshotPool; // 상태 저장 칸. (스택 깊이마다 하나씩 만들어 두고 고쳐 쓴다)
	/** @private @type { number } */ #globalAlpha;
	/** @private @type { string } */ #blendMode;
	/** @private @type { Map<string, number[]> } */ #blendFunctionTable;
	/** @private @type { Set<string> } */ #warnedBlendModes;
	/** @private @type { number } */ #shaderBlendModeIndex; // 지금 블렌드 모드의 셰이더 섞기 번호. (0 이면 고정 블렌딩)
	/** @private @type { ShaderProgram | null } */ #blendShaderProgram; // 셰이더 섞기 전용. (지연 생성)
	/** @private @type { ShaderProgram | null } */ #particleBlendShaderProgram; // 파티클 셰이더 섞기 전용. (지연 생성)
	/** @private @type { Map<number, object> } */ #backdropTargetTable; // 그릴 영역 아래를 떠 올 칸. (텍스처 형식 → { texture, framebuffer, width, height })
	/** @private @type { Map<WebGLFramebuffer | null, number> } */ #framebufferFormatTable; // 프레임버퍼마다 색 텍스처 형식. (프레임마다 잊는다)
	/** @private @type { boolean | null } */ #isCanvasBlitToRgb8Allowed; // 캔버스를 RGB8 칸으로 옮길 수 있는지. (처음 떠 올 때 한 번 옮겨 보고 컨텍스트가 사는 동안 기억한다, null 이면 아직)
	/** @private @type { object | null } */ #layerTarget; // 바꿔 끼운 셰이더로 먼저 그려 둘 칸. ({ texture, framebuffer, width, height }, 지연 생성)
	/** @private @type { object[] } */ #opacityLayerStack; // 열린 투명도 층. ({ target, previousFramebuffer, globalAlpha }, beginOpacityLayer 가 쌓는다)
	/** @private @type { object[] } */ #opacityLayerTargetPool; // 다 쓴 투명도 층 칸. ({ texture, framebuffer, stencilRenderbuffer, width, height }, 다시 쓴다)
	/** @private @type { object } */ #backdropRect; // 떠 올 영역. ({ x, y, width, height } GL 픽셀, 왼쪽 아래 원점, 고쳐 쓴다)
	/** @private @type { boolean } */ #isStencilRecording; // 스텐실에 자르기 영역을 적는 중인지. (색을 쓰지 않으므로 섞지 않는다)
	/** @private @type { boolean } */ #isBackdropBlurEnabled; // UI 뒤 흐림을 그리는지. (setBackdropBlurEnabled, 처음 참)
	/** @private @type { number } */ #backdropBlurResolutionScale; // UI 뒤 흐림의 해상도 배율. (setBackdropBlurResolutionScale, 처음 1)
	/** @private @type { BackdropBlurRenderer | null } */ #backdropBlurRenderer; // UI 뒤 흐림 그리개. (지연 생성)
	/** @private @type { Float64Array } */ #backdropBlurMaskShapeList; // 둥근 판 가리기 값 11 개의 64 비트 값. (깔 화소 구간을 이것으로 잰다, 고쳐 쓴다)
	/** @private @type { Float32Array } */ #backdropBlurMaskValueList; // 둥근 판 가리기 값 11 개. (BackdropBlurRenderer.blur 의 maskValueList, 고쳐 쓴다)
	/** @private @type { Float64Array } */ #backdropBlurSpanList; // 둥근 판을 깔 화소 구간. ([처음 화소, 끝 화소 다음], 고쳐 쓴다)
	/** @private @type { Float32Array } */ #backdropBlurTintValueList; // 둥근 판 바탕 섞기의 틴트 색 넷. (BackdropBlurRenderer.blendRoundRect, 고쳐 쓴다)
	/** @private @type { number } */ #backdropBlurResultGeneration; // 흐림 결과를 묶음에 넣었을 때의 묶음 번호. (#batchGeneration 과 다르면 그 결과는 이미 그렸다)
	/** @private @type { number } */ #backdropBlurResultCount; // 그 묶음에 넣은 흐림 결과 칸 번호의 다음 번호.
	/** @private @type { boolean } */ #isBackdropBlurEnabledQualityFollowing; // UI 뒤 흐림 켜기가 품질 항목 backdropBlurEnabled 를 따르는지. (처음 따름, setBackdropBlurEnabled 를 부르면 끈다)
	/** @private @type { boolean } */ #isBackdropBlurResolutionScaleQualityFollowing; // UI 뒤 흐림 해상도 배율이 품질 항목 backdropBlurResolutionScale 을 따르는지. (처음 따름, setBackdropBlurResolutionScale 을 부르면 끈다)
	/** @private @type { number } */ #appliedBackdropBlurQualityChangeSerial; // 마지막으로 따른 품질 설정의 바뀜 차례 번호.
	/** @private @type { TransformMatrix } */ #identityTransformMatrix; // 덧그림 칸을 옮겨 그릴 때 쓰는 단위 행렬.
	/** @private @type { object[] } */ #particleGroupRectList; // 셰이더 섞기로 함께 그릴 파티클 쿼드의 영역. (SHADER_BLEND_PARTICLE_GROUP_CAPACITY 칸, 고쳐 쓴다)
	/** @private @type { Color } */ #fillColor;
	/** @private @type { Color } */ #strokeColor;
	/** @private @type { Color } */ #whiteColor;
	/** @private @type { Color | null } */ #imageTintColor;
	/** @private @type { string } */ #fontString;
	/** @private @type { string } */ #textAlign;
	/** @private @type { string } */ #textBaseline;
	/** @private @type { string } */ #textDirection;
	/** @private @type { string } */ #textRenderMode; // 글자를 그리는 방식. (TextRenderMode 의 bitmap 이나 distanceField)
	/** @private @type { number } */ #textWeight; // 거리장 글자의 획 굵기에 더하는 폭. (글자 크기에 대한 비율, 0 이면 글꼴 그대로)
	/** @private @type { number } */ #textSoftness; // 거리장 글자의 가장자리 폭에 더하는 폭. (글자 크기에 대한 비율, 0 이면 화소 하나 폭)
	/** @private @type { Color } */ #distanceFieldTintColor; // 거리장 글자를 그리는 동안 틴트 자리에 거는 값. (네 칸의 뜻은 DISTANCE_FIELD_FUNCTION_SOURCE)
	/** @private @type { Color } */ #distanceFieldColor; // 거리장 글자의 색. (글자 색에 틴트를 미리 셈한 것)
	/** @private @type { object[] } */ #clipStack;
	/** @private @type { object[] } */ #clipEntryPool; // 클립 영역 칸. (클립 깊이마다 하나씩 만들어 두고 고쳐 쓴다)
	/** @private @type { Float32Array } */ #projectionMatrixArray;
	/** @private @type { Float32Array } */ #modelMatrixArray;
	/** @private @type { ShaderProgram | null } */ #uniformLocationProgram; // 아래 유니폼 자리를 찾아 둔 셰이더 프로그램.
	/** @private @type { WebGLUniformLocation | null } */ #modelMatrixLocation;
	/** @private @type { WebGLUniformLocation | null } */ #mainColorLocation;
	/** @private @type { WebGLUniformLocation | null } */ #tintColorLocation;
	/** @private @type { WebGLUniformLocation | null } */ #globalAlphaLocation;
	/** @private @type { boolean } */ #isUploadedUniformKnown; // 기본 프로그램에 마지막으로 올린 틴트와 전역 투명도를 알고 있는지.
	/** @private @type { number[] } */ #uploadedTintColorValueList; // 기본 프로그램에 마지막으로 올린 틴트. (r, g, b, a)
	/** @private @type { number } */ #uploadedGlobalAlpha; // 기본 프로그램에 마지막으로 올린 전역 투명도.
	/** @private @type { number } */ #appliedViewportWidth;
	/** @private @type { number } */ #appliedViewportHeight;
	/** @private @type { number } */ #textBakeScaleStep; // 텍스트 베이크 스케일 양자화 단위. (0 이면 양자화하지 않음)
	/** @private @type { number } */ #textBakeMotionScaleStep; // 배율이 움직이는 노드의 텍스트 베이크 스케일 양자화 단위. (textBakeScaleStep 이 0 일 때만 쓴다)
	/** @private @type { boolean } */ #isTextBakeScaleMoving; // 지금 그리는 노드의 배율이 지난 프레임과 달라 움직이는 중인지.
	/** @private @type { boolean } */ #isTextPixelSnapEnabled; // 텍스트 쿼드를 디바이스 픽셀 격자에 맞출지.
	/** @private @type { number } */ #drawCallCount; // 이번 프레임의 드로우 콜 수.
	/** @private @type { number } */ #drawVertexCount; // 이번 프레임에 그린 정점 수.
	/** @private @type { number } */ #lastFrameDrawCallCount; // 지난 프레임의 드로우 콜 수.
	/** @private @type { number } */ #lastFrameDrawVertexCount; // 지난 프레임에 그린 정점 수.
	/** @private @type { boolean } */ #isCullingEnabled; // 화면 밖 노드의 컴포넌트 그리기를 건너뛸지.
	/** @private @type { number } */ #culledNodeCount; // 이번 프레임에 화면 밖이라 컴포넌트를 건너뛴 노드 수.
	/** @private @type { number } */ #lastFrameCulledNodeCount; // 지난 프레임에 화면 밖이라 컴포넌트를 건너뛴 노드 수.
	/** @private @type { number } */ #drawFrameNumber; // 그리기 프레임 번호. (beginFrameStatistics 마다 하나씩 오른다, 노드가 지난 프레임에 그려졌는지 본다)
	/** @private @type { boolean } */ #isSubtreeCullingEnabled; // 화면 밖 하위 트리의 그리기 순회를 통째로 건너뛸지. (화면 밖 거르기가 켜졌을 때만, 기본 켜짐)
	/** @private @type { number } */ #culledSubtreeCount; // 이번 프레임에 화면 밖이라 그리기를 통째로 건너뛴 하위 트리 수.
	/** @private @type { number } */ #lastFrameCulledSubtreeCount; // 지난 프레임에 그 수.
	/** @private @type { Float64Array } */ #localVisibleKeyList; // 지역 좌표의 보이는 사각형을 셈한 때의 변환(a, b, c, d, e, f)과 보이는 디바이스 사각형(왼쪽, 위, 오른쪽, 아래). (같으면 다시 셈하지 않는다)
	/** @private @type { boolean } */ #isLocalVisibleBoundsKnown; // 지역 좌표의 보이는 사각형을 셈할 수 있었는지. (변환을 거꾸로 걸 수 없으면 거짓)
	/** @private @type { number } */ #localVisibleMinimumX; // 지금 변환의 지역 좌표로 옮긴 보이는 사각형의 경계 상자. (화면과 걸린 자르기, 한 디바이스 픽셀 넉넉히)
	/** @private @type { number } */ #localVisibleMinimumY;
	/** @private @type { number } */ #localVisibleMaximumX;
	/** @private @type { number } */ #localVisibleMaximumY;
	/** @private @type { boolean } */ #isLocalInnerBoundsKnown; // 지역 좌표의 보이는 사각형 안쪽 사각형을 셈했는지. (변환이 축에 맞을 때만, 돌림이나 기울임이 있으면 거짓)
	/** @private @type { number } */ #localInnerMinimumX; // 보이는 사각형을 한 디바이스 픽셀 좁혀 지금 변환의 지역 좌표로 옮긴 사각형. (이 안에 다 든 것은 보이는 사각형 안에 다 든다)
	/** @private @type { number } */ #localInnerMinimumY;
	/** @private @type { number } */ #localInnerMaximumX;
	/** @private @type { number } */ #localInnerMaximumY;
	/** @private @type { number } */ #clipStateSerial; // 지금 자르기 상태의 번호. (자르기를 걸면 새 번호, 풀면 걸기 전 번호로 돌아간다, 자르기가 없으면 0)
	/** @private @type { number } */ #clipStateSerialCounter; // 자르기를 걸 때마다 하나씩 오르는 수.
	/** @private @type { number } */ #insideVisibleClipStateSerial; // 하위 트리가 보이는 사각형 안에 다 든 노드를 그리는 동안 그 때의 자르기 상태 번호. (-1 이면 없음)
	/** @private @type { number } */ #insideVisibleViewportWidth; // 그 때의 뷰포트 너비.
	/** @private @type { number } */ #insideVisibleViewportHeight; // 그 때의 뷰포트 높이.
	/** @private @type { boolean } */ #isGeometryCachingEnabled; // 컴포넌트가 그린 정점을 캐시해 두고 바뀐 것만 다시 셈할지. (기본 켜짐)
	/** @private @type { WeakMap<Component, object> } */ #geometryCacheMap; // 컴포넌트마다의 기하 캐시.
	/** @private @type { object | null } */ #geometryActiveCache; // 지금 적거나 다시 옮기는 기하 캐시.
	/** @private @type { object | null } */ #geometryCaptureTarget; // 묶음에 넣은 정점을 받아 적을 명령. (null 이면 새 명령을 만든다)
	/** @private @type { number } */ #geometryVersionCounter; // 캐시 조각의 디바이스 정점을 고쳐 쓸 때마다 올리는 수.
	/** @private @type { Array<object> } */ #batchRetainedFlushList; // 프레임 안 그리기 차례마다 GPU 버퍼에 남겨 둔 묶음. (캐시 조각과 바로 쓴 구간의 차례를 적어 둔다)
	/** @private @type { object | null } */ #batchRetainedFlush; // 지금 묶음이 채우는 남김 칸. (null 이면 정점을 묶음 배열에 바로 쓰고 남기지 않는다)
	/** @private @type { number } */ #batchFlushIndex; // 이번 프레임에 그린 묶음 수. (남김 칸 번호)
	/** @private @type { number } */ #batchSegmentCount; // 지금 묶음에 적은 조각 수. (캐시 조각과 바로 쓴 구간)
	/** @private @type { number } */ #batchDeferredSegmentCount; // 그 가운데 정점을 묶음 배열에 아직 옮기지 않은 조각 수.
	/** @private @type { number[] } */ #batchDirtyRangeList; // 남긴 묶음에서 고쳐 올릴 정점 범위. ([시작, 끝, 시작, 끝, ...], 묶음을 그릴 때마다 다시 쓴다)
	/** @private @type { boolean } */ #isBatchSegmentDeferring; // 캐시 조각의 정점을 묶음 배열에 옮기지 않고 미루는지. (지난 프레임 같은 차례가 조각만으로 찼을 때만)
	/** @private @type { number } */ #retainedBatchCount; // 이번 프레임에 정점을 올리지 않고 남긴 버퍼로 그린 묶음 수.
	/** @private @type { number } */ #lastFrameRetainedBatchCount; // 지난 프레임의 그 수.
	/** @private @type { number } */ #geometryCacheGeneration; // 정점 셈을 바꾸는 설정이 바뀔 때마다 늘린다. (다르면 캐시를 다시 적는다)
	/** @private @type { number } */ #geometryCacheHitCount; // 이번 프레임에 캐시로 그린 컴포넌트 수.
	/** @private @type { number } */ #geometryRebuildCount; // 이번 프레임에 draw 를 불러 다시 셈한 컴포넌트 수. (캐시하는 컴포넌트만)
	/** @private @type { number } */ #lastFrameGeometryCacheHitCount; // 지난 프레임에 캐시로 그린 컴포넌트 수.
	/** @private @type { number } */ #lastFrameGeometryRebuildCount; // 지난 프레임에 다시 셈한 컴포넌트 수.
	/** @private @type { WebGLStateCache } */ #webGLStateCache; // 컨텍스트의 GL 상태 기억. (getParameter, isEnabled 를 GL 에 묻지 않고 답한다, Graphic 은 묶음과 상태를 따로 기억하지 않고 이것에 견준다)
	/** @private @type { string } */ #colorSpace; // 3D 색 공간. (ColorSpace, 생성 때 정함, 2D 묶음은 어느 값이든 감마 공간에서 합성한다)
	/** @private @type { string } */ #screenMsaaPath; // 화면 MSAA 길. (ScreenMsaaPath, 생성 때 정함)
	/** @private @type { ScreenFramebuffer | null } */ #screenFramebuffer; // 엔진 화면 판. (engine 길일 때만, canvas 길이면 null)
	/** @private @type { number } */ #canvasSampleCount; // 캔버스 기본 프레임 버퍼의 표본 수. (생성 때 읽음, antialias 를 끈 캔버스면 0)
	/** @private @type { number } */ #requestedScreenSampleCount; // 바라는 화면 표본 수. (setScreenSampleCount, canvas 길에서는 다음 실행부터 걸린다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { HTMLCanvasElement } canvas 그릴 캔버스. (WebGL2 컨텍스트를 얻지 못하면 오류를 던진다)
	 * @param { boolean } preserveDrawingBuffer 프레임이 끝난 뒤에도 그린 것을 캔버스에 남길지. (true 일 때만 남긴다)
	 * @param { boolean } [antialias] 캔버스의 멀티샘플 안티에일리어싱을 켤지. (기본 true, false 일 때만 끈다)
	 * @param { string } [colorSpace] 3D 색 공간. (ColorSpace, 기본 ColorSpace.gamma, 엔진은 EngineConfiguration.colorSpace 를 넘긴다)
	 * @param { boolean } [trackGpuMemory] GPU 메모리 셈을 처음부터 켤지. (기본 false, 엔진은 EngineConfiguration.trackGpuMemory 를 넘긴다)
	 * @param { string } [screenMsaaPath] 화면 MSAA 길. (ScreenMsaaPath, 기본 canvas 는 antialias 로 캔버스 MSAA 를 정한다.
	 * engine 은 캔버스를 antialias 없이 짓고 엔진 화면 판이 MSAA 를 맡아 setScreenSampleCount 가 다음 프레임부터 걸린다, 엔진은 EngineConfiguration.screenMsaaPath 를 넘긴다)
	 */
	constructor(canvas, preserveDrawingBuffer, antialias = true, colorSpace = ColorSpace.gamma, trackGpuMemory = false, screenMsaaPath = ScreenMsaaPath.canvas) {
		super();
		this.#colorSpace = readColorSpace(colorSpace);
		this.#screenMsaaPath = screenMsaaPath === ScreenMsaaPath.engine ? ScreenMsaaPath.engine : ScreenMsaaPath.canvas;
		const isEngineScreenMsaa = this.#screenMsaaPath === ScreenMsaaPath.engine;

		// preserveDrawingBuffer 를 켜면 프레임이 끝난 뒤에도 그린 것이 캔버스에 남는다.
		// 캔버스 위에 후처리를 얹는 프로젝트가 그 그림을 읽어 쓴다. (엔진 설정에서 켠다)
		// antialias 를 끄면 캔버스의 멀티샘플을 쓰지 않는다. (엔진 설정에서 끈다, 고해상도 모바일에서 리졸브 비용을 아낀다)
		// engine 길이면 캔버스는 늘 antialias 없이 짓고 엔진 화면 판이 MSAA 를 맡는다.
		const webGL2RenderingContext = canvas.getContext("webgl2", {
			alpha: false,
			stencil: true,
			antialias: !isEngineScreenMsaa && antialias !== false,
			premultipliedAlpha: true,
			preserveDrawingBuffer: preserveDrawingBuffer === true,
		}); // WebGL2RenderingContext
		if (!webGL2RenderingContext) {
			throw new Error("WebGL2 Not Supported.");
		}

		this.#canvas = canvas;
		this.#webGL2RenderingContext = webGL2RenderingContext;
		// 그리는 중에 GL 상태를 읽지 않게 컨텍스트의 상태 함수를 가로채 기억한다. (다른 GL 호출보다 먼저 건다)
		this.#webGLStateCache = WebGLStateCache.attach(webGL2RenderingContext);
		// GPU 메모리 셈. (개발용이라 기본은 꺼 둔다, 켜면 텍스처, 렌더버퍼, 버퍼를 짓고 크기를 정하는 함수를 가로챈다, 엔진 자원을 짓기 전에 걸어야 엔진 자원도 센다)
		this.#gpuMemoryTracker = trackGpuMemory === true ? GpuMemoryTracker.attach(webGL2RenderingContext) : null;
		this.#frameProfiler = null;
		this.#isFrameProfilerRequested = false;
		this.#isContextLost = false;
		this.#contextEventCallback = null;

		// 화면 MSAA. (캔버스 표본 수는 기본 프레임 버퍼가 묶인 지금 읽는다, engine 길이면 엔진 화면 판을 짓는다)
		this.#canvasSampleCount = webGL2RenderingContext.getParameter(webGL2RenderingContext.SAMPLES) ?? 0;
		this.#requestedScreenSampleCount = this.#canvasSampleCount;
		this.#screenFramebuffer = isEngineScreenMsaa ? new ScreenFramebuffer(webGL2RenderingContext, this.#webGLStateCache, preserveDrawingBuffer === true) : null;

		// 컨텍스트를 잃으면 preventDefault 로 되살림을 받고, 그리기를 멈추고, 기하 캐시와 남긴 묶음을 잊는다. (GL 묶음 기억은 상태 캐시가 스스로 잊는다)
		// 되살아나면 엔진이 짓는 기본 자원(셰이더 프로그램, 버텍스 어레이, 흰 텍스처, 묶어 그리기, 파티클, 섞기 프로그램, 그림 텍스처, 글자 아틀라스)을 다시 짓고 그리기를 잇는다.
		// 게임이 지은 GL 객체(자기 셰이더 프로그램, 렌더 타겟, 3D 렌더러와 메시)는 잃은 컨텍스트의 객체라 엔진이 다시 짓지 못한다. 엔진이 알리는 "restored" 에서 게임이 다시 짓는다.
		const forgetGeometry = () => {
			this.#geometryCacheGeneration += 1;
			for (const retainedFlush of this.#batchRetainedFlushList) {
				retainedFlush.vertexArray = null;
				retainedFlush.vertexBuffer = null;
				retainedFlush.bufferVertexCount = 0;
				retainedFlush.isValid = false;
			}
		};
		canvas.addEventListener("webglcontextlost", (event) => {
			event.preventDefault();
			this.#isContextLost = true;
			if (this.#screenFramebuffer !== null) {
				this.#screenFramebuffer.forget();
			}
			this.#batchVertexCount = 0;
			this.#batchTextureCount = 0;
			this.#isBatchSegmentDeferring = false;
			forgetGeometry();
			this.notifyContextEvent("lost");
		});
		canvas.addEventListener("webglcontextrestored", () => {
			forgetGeometry();
			try {
				this.restoreContextResources(webGL2RenderingContext);
			}
			catch (error) {
				console.error(error);
				console.error("Graphic: WebGL2 context restored, but the engine failed to rebuild its resources. Drawing stays stopped.");
				return;
			}
			this.#isContextLost = false;
			this.notifyContextEvent("restored");
		});
		this.#isForceGizmosVisible = false;
		this.#isImageSmoothingEnabled = true;
		this.#isImageMipmapEnabled = false;
		this.#imageMipmapBias = 0;
		this.#isDynamicAtlasEnabled = false;
		this.#dynamicAtlasPageSize = 2048;
		this.#dynamicAtlasMaximumImageSize = 256;
		this.#dynamicAtlas = null;
		this.#dynamicAtlasDrawEntry = null;
		this.#imageSmoothingQuality = "high";

		// 셰이더 프로그램, 버텍스 어레이와 버퍼, 흰 텍스처. (컨텍스트를 되살릴 때 같은 길로 다시 짓는다)
		this.createCoreResources(webGL2RenderingContext);
		const shaderProgram = this.getShaderProgram();

		// 파티클 배치 자원. (처음 쓸 때 만든다)
		this.#particleShaderProgram = null;
		this.#particleVertexArray = null;
		this.#particleVertexBuffer = null;
		this.#particleVertexData = null;
		this.#softDiscTexture = null;

		// 묶어 그리기 자원. (켤 때 만든다)
		this.#isBatchingEnabled = false;
		this.#batchShaderProgram = null;
		this.#batchVertexArray = null;
		this.#batchVertexBuffer = null;
		this.#batchVertexData = null;
		this.#batchVertexCount = 0;
		this.#isBatchFlushScheduled = false;
		this.#scheduledBatchFlush = () => {
			this.#isBatchFlushScheduled = false;
			this.flushBatch();
		};
		this.#batchTextureList = [];
		this.#batchTextureCount = 0;
		this.#batchTextureSlotCount = 1;
		this.#batchClipRectData = null;
		this.#batchClipRectCount = 1;
		this.#batchGeneration = 0;
		this.#uploadedBatchProjectionMatrixArray = new Float32Array(9);
		this.#uploadedBatchFramebufferHeight = -1;
		this.#uploadedBatchClipRectData = null;
		this.#uploadedBatchClipRectCount = 0;
		this.#isShaderClipActive = false;
		this.#shaderClipRect = new Float32Array(4);
		this.#shaderClipSlot = 0;
		this.#shaderClipSlotGeneration = -1;
		this.#stencilClipDepth = 0;
		this.#isClipScissorEnabled = false;
		this.#framebufferSampleState = -1;

		// 캐시. (캐시가 텍스처를 묶을 때도 이 Graphic 이 묶은 텍스처를 기억하게 묶는 함수를 넘긴다)
		const textureBinder = (texture) => {
			this.bindTexture(texture);
		};
		this.#imageTextureCache = new ImageTextureCache(webGL2RenderingContext, textureBinder);
		// 미리 푼 그림 보관소에 이 컨텍스트를 그림 주인으로 알린다. (주인을 모르는 그림을 미리 올릴지 가를 때 주인 수를 센다)
		DecodedImageStore.addOwner(webGL2RenderingContext);
		// 글리프 아틀라스 장을 비워 덮어쓰기 전에 쌓아 둔 묶음을 먼저 그린다. (묶음에 그 장을 쓰는 글자가 있을 수 있다)
		const beforeTextureOverwrite = () => {
			this.flushBatch();
		};
		this.#textStringTextureCache = new TextStringTextureCache(webGL2RenderingContext, textureBinder, beforeTextureOverwrite);

		// 상태.
		this.#transformMatrix = new TransformMatrix();
		this.#stateStack = [];
		this.#stateSnapshotPool = [];
		this.#globalAlpha = 1.0;
		this.#blendMode = "source-over";
		this.#warnedBlendModes = new Set();
		this.#shaderBlendModeIndex = 0;
		this.#blendShaderProgram = null;
		this.#particleBlendShaderProgram = null;
		this.#backdropTargetTable = new Map();
		this.#framebufferFormatTable = new Map();
		this.#isCanvasBlitToRgb8Allowed = null;
		this.#layerTarget = null;
		this.#opacityLayerStack = [];
		this.#opacityLayerTargetPool = [];
		this.#backdropRect = { x: 0, y: 0, width: 0, height: 0 };
		this.#isStencilRecording = false;
		this.#isBackdropBlurEnabled = true;
		this.#backdropBlurResolutionScale = 1;
		this.#backdropBlurRenderer = null;
		this.#backdropBlurMaskShapeList = new System.Float64Array(11);
		this.#backdropBlurMaskValueList = new System.Float32Array(11);
		this.#backdropBlurSpanList = new System.Float64Array(2);
		this.#backdropBlurTintValueList = new System.Float32Array(4);
		this.#backdropBlurResultGeneration = -1;
		this.#backdropBlurResultCount = 0;
		this.#isBackdropBlurEnabledQualityFollowing = true;
		this.#isBackdropBlurResolutionScaleQualityFollowing = true;
		this.#appliedBackdropBlurQualityChangeSerial = -1;
		this.#identityTransformMatrix = new TransformMatrix();
		this.#particleGroupRectList = [];
		for (let rectIndex = 0; rectIndex < SHADER_BLEND_PARTICLE_GROUP_CAPACITY; ++rectIndex) {
			this.#particleGroupRectList.push({ x: 0, y: 0, width: 0, height: 0 });
		}
		this.#fillColor = Color.black();
		this.#strokeColor = Color.black();
		this.#whiteColor = Color.white();
		this.#imageTintColor = null;
		this.#fontString = "10px sans-serif";
		this.#textAlign = "start";
		this.#textDirection = "inherit";
		this.#textRenderMode = TextRenderMode.bitmap;
		this.#textWeight = 0;
		this.#textSoftness = 0;
		this.#distanceFieldTintColor = new Color(0, 0, 0, DISTANCE_FIELD_TINT_ALPHA);
		this.#distanceFieldColor = new Color(1, 1, 1, 1);
		this.#textBaseline = "alphabetic";
		this.#clipStack = [];
		this.#clipEntryPool = [];
		this.#projectionMatrixArray = new Float32Array(9);
		this.#modelMatrixArray = new Float32Array(9);
		this.#uniformLocationProgram = null;
		this.#modelMatrixLocation = null;
		this.#mainColorLocation = null;
		this.#tintColorLocation = null;
		this.#globalAlphaLocation = null;
		this.#isUploadedUniformKnown = false;
		this.#uploadedTintColorValueList = [0, 0, 0, 0];
		this.#uploadedGlobalAlpha = 1.0;
		this.#appliedViewportWidth = 0;
		this.#appliedViewportHeight = 0;
		this.#textBakeScaleStep = DEFAULT_TEXT_BAKE_SCALE_STEP;
		this.#textBakeMotionScaleStep = DEFAULT_TEXT_BAKE_SCALE_STEP;
		this.#isTextBakeScaleMoving = false;
		this.#isTextPixelSnapEnabled = false;
		this.#drawCallCount = 0;
		this.#drawVertexCount = 0;
		this.#lastFrameDrawCallCount = 0;
		this.#lastFrameDrawVertexCount = 0;
		this.#isCullingEnabled = false;
		this.#culledNodeCount = 0;
		this.#lastFrameCulledNodeCount = 0;
		this.#drawFrameNumber = 0;
		this.#isSubtreeCullingEnabled = true;
		this.#culledSubtreeCount = 0;
		this.#lastFrameCulledSubtreeCount = 0;
		this.#localVisibleKeyList = new System.Float64Array(10).fill(System.Number.NaN);
		this.#isLocalVisibleBoundsKnown = false;
		this.#localVisibleMinimumX = 0;
		this.#localVisibleMinimumY = 0;
		this.#localVisibleMaximumX = 0;
		this.#isLocalInnerBoundsKnown = false;
		this.#localInnerMinimumX = 0;
		this.#localInnerMinimumY = 0;
		this.#localInnerMaximumX = 0;
		this.#localInnerMaximumY = 0;
		this.#clipStateSerial = 0;
		this.#clipStateSerialCounter = 0;
		this.#insideVisibleClipStateSerial = -1;
		this.#insideVisibleViewportWidth = 0;
		this.#insideVisibleViewportHeight = 0;
		this.#localVisibleMaximumY = 0;
		this.#isGeometryCachingEnabled = true;
		this.#geometryCacheMap = new WeakMap();
		this.#geometryActiveCache = null;
		this.#geometryCaptureTarget = null;
		this.#geometryCacheGeneration = 0;
		this.#geometryCacheHitCount = 0;
		this.#geometryRebuildCount = 0;
		this.#lastFrameGeometryCacheHitCount = 0;
		this.#lastFrameGeometryRebuildCount = 0;
		this.#geometryVersionCounter = 0;
		this.#batchRetainedFlushList = [];
		this.#batchRetainedFlush = null;
		this.#batchFlushIndex = 0;
		this.#batchSegmentCount = 0;
		this.#batchDeferredSegmentCount = 0;
		this.#batchDirtyRangeList = [];
		this.#isBatchSegmentDeferring = false;
		this.#retainedBatchCount = 0;
		this.#lastFrameRetainedBatchCount = 0;

		// 블렌드 함수 매핑 테이블. (프리멀티플라이드 알파 기준)
		// - 고정 블렌딩으로 재현 가능한 모드만 등록. 그 외(SHADER_BLEND_MODE_INDEX_TABLE)는 셰이더로 섞는다.
		// - 포터 더프 연산자는 W3C Compositing and Blending Level 1 의 9.1 장 Fa, Fb 를 그대로 계수로 쓴다. (co = cs x Fa + cb x Fb, 알파도 같은 계수라 blendFunc 하나로 된다)
		//   source-out: Fa = 1 - αb, Fb = 0 / source-atop: Fa = αb, Fb = 1 - αs / destination-atop: Fa = 1 - αb, Fb = αs / xor: Fa = 1 - αb, Fb = 1 - αs
		this.#blendFunctionTable = new Map([
			["source-over", [webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA]],
			["lighter", [webGL2RenderingContext.ONE, webGL2RenderingContext.ONE]],
			["multiply", [webGL2RenderingContext.DST_COLOR, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA]],
			["screen", [webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_COLOR]],
			["destination-over", [webGL2RenderingContext.ONE_MINUS_DST_ALPHA, webGL2RenderingContext.ONE]],
			["destination-out", [webGL2RenderingContext.ZERO, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA]],
			["source-in", [webGL2RenderingContext.DST_ALPHA, webGL2RenderingContext.ZERO]],
			["destination-in", [webGL2RenderingContext.ZERO, webGL2RenderingContext.SRC_ALPHA]],
			["copy", [webGL2RenderingContext.ONE, webGL2RenderingContext.ZERO]],
			["source-out", [webGL2RenderingContext.ONE_MINUS_DST_ALPHA, webGL2RenderingContext.ZERO]],
			["source-atop", [webGL2RenderingContext.DST_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA]],
			["destination-atop", [webGL2RenderingContext.ONE_MINUS_DST_ALPHA, webGL2RenderingContext.SRC_ALPHA]],
			["xor", [webGL2RenderingContext.ONE_MINUS_DST_ALPHA, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA]],
		]);

		// 고정 렌더 상태.
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);

		// 텍스처 유닛 고정.
		this.useShaderProgram(shaderProgram);
		const mainTextureLocation = shaderProgram.getUniformLocation("mainTexture");
		webGL2RenderingContext.uniform1i(mainTextureLocation, 0);
		this.applyImageMipmapBias(shaderProgram);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);

		// 묶어 그리기와 화면 밖 거르기는 기본으로 켠다. (지금 엔진을 쓰는 게임들이 묶어 그리기를 켜고 돌았고, 거르기는 내용 영역 안에만 그린다고 알린 컴포넌트만 거른다)
		this.setBatchingEnabled(true);
		this.setCullingEnabled(true);
	}

	//==============================================================================
	// 설정 반영. (매 프레임 시작 시 엔진이 호출)
	// - 캔버스 크기 변화 감지 및 뷰포트/프로젝션 갱신.
	// - 프레임 시작 기준 상태로 리셋.
	//==============================================================================
	/**
	 * @param { Engine } engine 엔진.
	 */
	applySettings(engine) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.#shaderProgramOverride = null;
		const shaderProgram = this.getShaderProgram();

		// 뷰포트/프로젝션 갱신.
		const drawingBufferWidth = webGL2RenderingContext.drawingBufferWidth;
		const drawingBufferHeight = webGL2RenderingContext.drawingBufferHeight;
		if (drawingBufferWidth !== this.#appliedViewportWidth || drawingBufferHeight !== this.#appliedViewportHeight) {
			webGL2RenderingContext.viewport(0, 0, drawingBufferWidth, drawingBufferHeight);
			this.#projectionMatrixArray[0] = 2 / drawingBufferWidth;
			this.#projectionMatrixArray[1] = 0;
			this.#projectionMatrixArray[2] = 0;
			this.#projectionMatrixArray[3] = 0;
			this.#projectionMatrixArray[4] = -2 / drawingBufferHeight;
			this.#projectionMatrixArray[5] = 0;
			this.#projectionMatrixArray[6] = -1;
			this.#projectionMatrixArray[7] = 1;
			this.#projectionMatrixArray[8] = 1;
			this.#appliedViewportWidth = drawingBufferWidth;
			this.#appliedViewportHeight = drawingBufferHeight;
		}

		// 프로그램/버퍼 바인딩 및 프로젝션 업로드. (바깥 WebGL 이 바꾼 묶음은 상태 캐시가 알므로 따로 잊지 않는다)
		this.useShaderProgram(shaderProgram);
		webGL2RenderingContext.bindVertexArray(this.getVertexArray());
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.getVertexBuffer());
		const projectionMatrixLocation = shaderProgram.getUniformLocation("projectionMatrix");
		webGL2RenderingContext.uniformMatrix3fv(projectionMatrixLocation, false, this.#projectionMatrixArray);

		// 프레임 시작 기준 상태로 리셋.
		// 프레임버퍼의 색 형식은 프레임 사이에 렌더 타겟을 다시 만들었을 수 있어 잊는다.
		this.#stateStack.length = 0;
		this.#isUploadedUniformKnown = false;
		this.#uploadedBatchFramebufferHeight = -1;
		this.#uploadedBatchClipRectCount = 0;
		this.#framebufferFormatTable.clear();
		if (this.#backdropBlurRenderer !== null) {
			this.#backdropBlurRenderer.beginFrame();
		}
		this.#transformMatrix.setIdentity();
		this.#globalAlpha = 1.0;
		this.#imageTintColor = null;
		this.setBlendMode("source-over");

		// 클리핑 상태 리셋. (비정상 종료로 스택이 남아 있어도 복구)
		if (this.#clipStack.length > 0) {
			this.#clipStack.length = 0;
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
		}
		this.#clipStateSerial = 0;
		this.#insideVisibleClipStateSerial = -1;
		this.#stencilClipDepth = 0;
		this.#isShaderClipActive = false;
		this.#shaderClipSlot = 0;
		webGL2RenderingContext.clearStencil(0);
		webGL2RenderingContext.clear(webGL2RenderingContext.STENCIL_BUFFER_BIT);
		this.#webGLStateCache.takeStencilWritten();
	}

	//==============================================================================
	// 이미지 스무딩 활성화 여부 설정.
	// - 도트(픽셀) 스프라이트 게임은 false 로 설정해 선명하게 렌더링.
	//==============================================================================
	/**
	 * @param { boolean } value 참이면 이미지를 부드럽게(LINEAR), 거짓이면 또렷하게(NEAREST) 뽑는다.
	 */
	setImageSmoothingEnabled(value) {
		this.#isImageSmoothingEnabled = value;
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 이미지 스무딩 활성화 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 이미지 스무딩이 켜졌으면 참.
	 */
	isImageSmoothingEnabled() {
		return this.#isImageSmoothingEnabled;
	}

	//==============================================================================
	// 이미지 밉맵 활성화 여부 설정. (기본 false)
	// - 켜면 스무딩이 켜진 이미지 텍스처에 밉맵을 만들고 축소 필터를 LINEAR_MIPMAP_LINEAR 로 한다.
	// - 큰 그림(아틀라스 등)을 크게 줄여 그릴 때 가장자리의 계단과 자글거림이 줄어든다.
	// - 아틀라스는 그림 둘레의 여백(늘여 붙인 가장자리)이 넉넉해야 작은 밉맵 단계에서 옆 그림이 번져 들지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } value 이미지 밉맵을 켤지.
	 */
	setImageMipmapEnabled(value) {
		this.#isImageMipmapEnabled = value;
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 이미지 밉맵 활성화 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 이미지 밉맵이 켜졌으면 참.
	 */
	isImageMipmapEnabled() {
		return this.#isImageMipmapEnabled;
	}

	//==============================================================================
	// 실행 중 아틀라스 켜고 끄기. (기본 false, 코코스의 Dynamic Atlas, 유니티 UI Toolkit 의 동적 아틀라스와 같은 자리)
	// - 켜면 따로따로 읽은 작은 그림들을 텍스처 몇 장에 모아, 그림이 바뀔 때마다 끊기던 그리기 묶음을 잇는다. 화면은 끈 것과 같다. (늘려 그릴 때 보간의 끝자리만 다를 수 있다)
	// - 그림 그리기(drawImage 와 그 형제들, Sprite, UIImageView, 나인 슬라이스)가 처음 그릴 때 저절로 모은다. 파티클과 타일맵처럼 텍스처를 직접 받는 곳은 그대로다.
	// - 모으지 않는 것: 스무딩을 끈 그리기, 이미지 밉맵을 켠 그리기, 캔버스, 렌더 타깃 그림, 압축 그림, 한도(setDynamicAtlasMaximumImageSize)보다 큰 그림,
	//   그림 밖까지 나간 조각, 아주 작게 줄인 그리기, 바꿔 끼운 셰이더. 이것들은 지금처럼 제 텍스처로 그린다.
	// - 자리가 모자라면 사라진 그림과 한동안 그리지 않은 그림을 놓고, 그래도 모자라면 새 장을 짓는다. (많아야 4 장, 그 뒤로는 모으지 않는다)
	// - 끄면 모은 텍스처를 모두 지운다.
	//==============================================================================
	/**
	 * @param { boolean } isDynamicAtlasEnabled 켤지. (true 일 때만 켠다)
	 * @example <caption>작은 그림을 모아 그리고 그리기 호출 수 보기</caption>
	 * import { Engine, EngineConfiguration, Scene, ImageAsset, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		engine.getGraphic().setDynamicAtlasMaximumImageSize(1024);
	 * 		engine.getGraphic().setDynamicAtlasEnabled(true);
	 * 		this.imageAsset = new ImageAsset();
	 * 		await this.imageAsset.load("examples/assets/spritesheet.png");
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.drawImage(this.imageAsset.getImage(), Vector2.create(170, 30), Vector2.create(300, 300));
	 * 		console.log(graphic.getDynamicAtlasImageCount(), graphic.getLastFrameDrawCallCount());
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setDynamicAtlasEnabled(isDynamicAtlasEnabled) {
		const isEnabled = isDynamicAtlasEnabled === true;
		if (this.#isDynamicAtlasEnabled === isEnabled) {
			return;
		}
		this.#isDynamicAtlasEnabled = isEnabled;
		this.destroyDynamicAtlas();
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 실행 중 아틀라스를 켰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켰으면 참.
	 */
	isDynamicAtlasEnabled() {
		return this.#isDynamicAtlasEnabled;
	}

	//==============================================================================
	// 실행 중 아틀라스 한 장의 크기 설정. (기본 2048, RGBA8 한 장이 16 MiB)
	// - 64 보다 작으면 64 로, 기기 한도보다 크면 한도로 자른다. 이미 모은 것이 있으면 지우고 새 크기로 다시 모은다.
	//==============================================================================
	/**
	 * @param { number } pageSize 한 변의 화소 수. (정수로 내린다, 유한한 수가 아니면 무시한다)
	 */
	setDynamicAtlasPageSize(pageSize) {
		if (!System.Number.isFinite(pageSize)) {
			return;
		}
		this.#dynamicAtlasPageSize = System.Math.max(64, System.Math.floor(pageSize));
		this.destroyDynamicAtlas();
	}

	//==============================================================================
	// 실행 중 아틀라스 한 장의 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 한 변의 화소 수. (설정한 값, 기기 한도로 자르기 전)
	 */
	getDynamicAtlasPageSize() {
		return this.#dynamicAtlasPageSize;
	}

	//==============================================================================
	// 실행 중 아틀라스가 모을 그림의 가장 큰 크기 설정. (기본 256, 너비와 높이가 모두 이 안이어야 모은다)
	//==============================================================================
	/**
	 * @param { number } maximumImageSize 긴 쪽의 화소 수. (정수로 내린다, 유한한 수가 아니면 무시한다, 이미 모은 그림은 그대로 둔다)
	 */
	setDynamicAtlasMaximumImageSize(maximumImageSize) {
		if (!System.Number.isFinite(maximumImageSize)) {
			return;
		}
		this.#dynamicAtlasMaximumImageSize = System.Math.max(0, System.Math.floor(maximumImageSize));
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 실행 중 아틀라스가 모을 그림의 가장 큰 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 긴 쪽의 화소 수.
	 */
	getDynamicAtlasMaximumImageSize() {
		return this.#dynamicAtlasMaximumImageSize;
	}

	//==============================================================================
	// 실행 중 아틀라스의 장 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 장 수. (꺼졌거나 아직 모은 것이 없으면 0)
	 */
	getDynamicAtlasPageCount() {
		return this.#dynamicAtlas !== null ? this.#dynamicAtlas.getPageCount() : 0;
	}

	//==============================================================================
	// 실행 중 아틀라스가 모은 그림 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 그림 수. (꺼졌거나 아직 모은 것이 없으면 0)
	 */
	getDynamicAtlasImageCount() {
		return this.#dynamicAtlas !== null ? this.#dynamicAtlas.getImageCount() : 0;
	}

	//==============================================================================
	// 실행 중 아틀라스 지우기. (쌓인 묶음을 먼저 그린다, 켜져 있으면 다음에 그릴 때 다시 모은다)
	//==============================================================================
	/**
	 * @private
	 */
	destroyDynamicAtlas() {
		if (this.#dynamicAtlas === null) {
			return;
		}
		this.#dynamicAtlas.destroy();
		this.#dynamicAtlas = null;
	}

	//==============================================================================
	// 지금 상태로 그리는 그림을 실행 중 아틀라스에서 그려도 되는지. (스무딩을 켜고 밉맵을 끄고 묶어 그리는 보통 그리기만)
	//==============================================================================
	/**
	 * @private
	 * @returns { boolean }
	 */
	isDynamicAtlasDrawable() {
		return this.#isDynamicAtlasEnabled && this.#isImageSmoothingEnabled && !this.#isImageMipmapEnabled && this.#isBatchingEnabled && this.#shaderProgramOverride === null;
	}

	//==============================================================================
	// 그림의 아틀라스 자리 반환. (없으면 모은다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } image 그림. (DynamicAtlas.isAtlasImage 가 참인 것)
	 * @returns { object | null } 자리. (자리가 없으면 null)
	 */
	readDynamicAtlasEntry(image) {
		if (this.#dynamicAtlas === null) {
			const textureBinder = (texture) => {
				this.bindTexture(texture);
			};
			const releaseCallback = () => {
				// 놓은 자리를 읽는 정점이 쌓여 있을 수 있어 먼저 그리고, 옛 자리를 적은 기하 캐시를 잊는다.
				this.flushBatch();
				this.#geometryCacheGeneration += 1;
			};
			this.#dynamicAtlas = new DynamicAtlas(this.getWebGL2RenderingContext(), this.#dynamicAtlasPageSize, textureBinder, releaseCallback);
		}
		const atlasEntry = this.#dynamicAtlas.findEntry(image, this.#drawFrameNumber);
		return atlasEntry !== null ? atlasEntry : this.#dynamicAtlas.insert(image, this.#drawFrameNumber, this.getImageTextureCache());
	}

	//==============================================================================
	// 이미지 밉맵 단계 보정 설정. (기본 0)
	// - 밉맵 단계를 고를 때 더하는 값. 음수면 한 단계 큰 그림 쪽을 골라 또렷해지고, 너무 작으면 다시 자글거린다. (-0.5 안팎)
	// - 기본 셰이더(낱장, 묶어 그리기, 파티클)에 적용한다. 바꿔 끼운 셰이더는 textureLodBias 유니폼이 있으면 받는다.
	//==============================================================================
	/**
	 * @param { number } value 밉맵 단계에 더할 값. (음수면 또렷해진다)
	 */
	setImageMipmapBias(value) {
		this.flushBatch();
		this.#imageMipmapBias = value;
		const shaderPrograms = [this.#shaderProgram, this.#batchShaderProgram, this.#particleShaderProgram, this.#blendShaderProgram, this.#particleBlendShaderProgram, this.#shaderProgramOverride];
		for (const shaderProgram of shaderPrograms) {
			if (!shaderProgram) {
				continue;
			}
			this.useShaderProgram(shaderProgram);
			this.applyImageMipmapBias(shaderProgram);
		}
		const activeShaderProgram = this.getShaderProgram();
		this.useShaderProgram(activeShaderProgram);
	}

	//==============================================================================
	// 이미지 밉맵 단계 보정 반환.
	//==============================================================================
	/**
	 * @returns { number } 밉맵 단계 보정 값.
	 */
	getImageMipmapBias() {
		return this.#imageMipmapBias;
	}

	//==============================================================================
	// 사용 중인 셰이더 프로그램에 밉맵 단계 보정 적용. (유니폼이 없는 프로그램은 넘어간다)
	//==============================================================================
	/**
	 * @private
	 * @param { ShaderProgram } shaderProgram
	 */
	applyImageMipmapBias(shaderProgram) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const textureLodBiasLocation = shaderProgram.getUniformLocation("textureLodBias");
		if (textureLodBiasLocation === null) {
			return;
		}
		const imageMipmapBias = this.getImageMipmapBias();
		webGL2RenderingContext.uniform1f(textureLodBiasLocation, imageMipmapBias);
	}

	//==============================================================================
	// 이미지 스무딩 퀄리티 설정. ("low", "medium", "high")
	// - WebGL2 에서는 LINEAR/NEAREST 이분법이라 보관만 한다.
	//==============================================================================
	/**
	 * @param { string } value "low", "medium", "high" 가운데. (보관만 한다)
	 */
	setImageSmoothingQuality(value) {
		this.#imageSmoothingQuality = value;
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 이미지 스무딩 퀄리티 반환. ("low", "medium", "high", 처음은 "high")
	//==============================================================================
	/**
	 * @returns { string } 이미지 스무딩 퀄리티.
	 */
	getImageSmoothingQuality() {
		return this.#imageSmoothingQuality;
	}

	//==============================================================================
	// 모든 기즈모 강제 표시 설정.
	//==============================================================================
	/**
	 * @param { boolean } isForceGizmosVisible 참이면 노드마다의 설정과 상관없이 모든 기즈모를 그린다.
	 */
	setForceGizmosVisible(isForceGizmosVisible) {
		this.#isForceGizmosVisible = isForceGizmosVisible;
	}

	//==============================================================================
	// 모든 기즈모 강제 표시 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 모든 기즈모를 강제로 그리면 참.
	 */
	isForceGizmosVisible() {
		return this.#isForceGizmosVisible;
	}

	//==============================================================================
	// 상태 저장. (변환/알파/블렌드/색상/폰트/틴트, Canvas2D save 대응)
	//==============================================================================
	/**
	 * @example <caption>상태를 저장하고 돌려 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.pushState();
	 * 		graphic.translate(320, 180);
	 * 		graphic.rotate(Math.PI / 6);
	 * 		graphic.setGlobalAlpha(0.5);
	 * 		graphic.setFillColor("#ff6600");
	 * 		graphic.drawRect(Rect.create(-50, -50, 100, 100));
	 * 		graphic.popState();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	pushState() {
		// 저장할 때마다 행렬 복제본과 상태 객체를 새로 만들지 않고, 스택 깊이마다 만들어 둔 칸에 적는다.
		const depth = this.#stateStack.length;
		let stateSnapshot = this.#stateSnapshotPool[depth];
		if (stateSnapshot === undefined) {
			stateSnapshot = {
				transformMatrix: null,
				matrixA: 1,
				matrixB: 0,
				matrixC: 0,
				matrixD: 1,
				matrixE: 0,
				matrixF: 0,
				globalAlpha: 1.0,
				blendMode: "",
				fillColor: null,
				strokeColor: null,
				imageTintColor: null,
				fontString: "",
				textAlign: "",
				textBaseline: "",
				textDirection: "",
				textRenderMode: "",
				textWeight: 0,
				textSoftness: 0,
			};
			this.#stateSnapshotPool.push(stateSnapshot);
		}

		// 행렬은 지금 행렬 객체와 그 값을 적는다. (복원할 때 이 객체에 값을 되돌려 적고 다시 지금 행렬로 삼는다)
		const transformMatrix = this.#transformMatrix;
		stateSnapshot.transformMatrix = transformMatrix;
		stateSnapshot.matrixA = transformMatrix.a;
		stateSnapshot.matrixB = transformMatrix.b;
		stateSnapshot.matrixC = transformMatrix.c;
		stateSnapshot.matrixD = transformMatrix.d;
		stateSnapshot.matrixE = transformMatrix.e;
		stateSnapshot.matrixF = transformMatrix.f;
		stateSnapshot.globalAlpha = this.#globalAlpha;
		stateSnapshot.blendMode = this.#blendMode;
		stateSnapshot.fillColor = this.#fillColor;
		stateSnapshot.strokeColor = this.#strokeColor;
		stateSnapshot.imageTintColor = this.#imageTintColor;
		stateSnapshot.fontString = this.#fontString;
		stateSnapshot.textAlign = this.#textAlign;
		stateSnapshot.textBaseline = this.#textBaseline;
		stateSnapshot.textDirection = this.#textDirection;
		stateSnapshot.textRenderMode = this.#textRenderMode;
		stateSnapshot.textWeight = this.#textWeight;
		stateSnapshot.textSoftness = this.#textSoftness;
		this.#stateStack.push(stateSnapshot);
	}

	//==============================================================================
	// 상태 복원. (Canvas2D restore 대응)
	//==============================================================================
	popState() {
		const stateSnapshot = this.#stateStack.pop();
		if (!stateSnapshot) {
			return;
		}

		const transformMatrix = stateSnapshot.transformMatrix;
		transformMatrix.setTransform(stateSnapshot.matrixA, stateSnapshot.matrixB, stateSnapshot.matrixC, stateSnapshot.matrixD, stateSnapshot.matrixE, stateSnapshot.matrixF);
		this.#transformMatrix = transformMatrix;
		stateSnapshot.transformMatrix = null;
		this.#globalAlpha = stateSnapshot.globalAlpha;
		this.#fillColor = stateSnapshot.fillColor;
		this.#strokeColor = stateSnapshot.strokeColor;
		this.#imageTintColor = stateSnapshot.imageTintColor;
		this.#fontString = stateSnapshot.fontString;
		this.#textAlign = stateSnapshot.textAlign;
		this.#textBaseline = stateSnapshot.textBaseline;
		this.#textDirection = stateSnapshot.textDirection;
		this.#textRenderMode = stateSnapshot.textRenderMode;
		this.#textWeight = stateSnapshot.textWeight;
		this.#textSoftness = stateSnapshot.textSoftness;
		if (this.#blendMode !== stateSnapshot.blendMode) {
			this.setBlendMode(stateSnapshot.blendMode);
		}
	}

	//==============================================================================
	// 이동 변환 누적.
	//==============================================================================
	/**
	 * @param { number } x X 이동량.
	 * @param { number } y Y 이동량.
	 */
	translate(x, y) {
		this.#transformMatrix.translate(x, y);
	}

	//==============================================================================
	// 회전 변환 누적.
	//==============================================================================
	/**
	 * @param { number } radian 회전각. (라디안, 양수면 화면에서 시계 방향)
	 */
	rotate(radian) {
		this.#transformMatrix.rotate(radian);
	}

	//==============================================================================
	// 크기 변환 누적.
	//==============================================================================
	/**
	 * @param { number } x X 배율.
	 * @param { number } y Y 배율.
	 */
	scale(x, y) {
		this.#transformMatrix.scale(x, y);
	}

	//==============================================================================
	// 변환 행렬 직접 설정. (Canvas2D setTransform(a, b, c, d, e, f) 대응)
	//==============================================================================
	/**
	 * @param { number } a 가로 배율. (x' = a x + c y + e)
	 * @param { number } b 세로 기울임. (y' = b x + d y + f)
	 * @param { number } c 가로 기울임. (x' = a x + c y + e)
	 * @param { number } d 세로 배율. (y' = b x + d y + f)
	 * @param { number } e 가로 이동. (x' = a x + c y + e)
	 * @param { number } f 세로 이동. (y' = b x + d y + f)
	 */
	setTransform(a, b, c, d, e, f) {
		this.#transformMatrix.setTransform(a, b, c, d, e, f);
	}

	//==============================================================================
	// 변환 행렬 초기화.
	//==============================================================================
	resetTransform() {
		this.#transformMatrix.setIdentity();
	}

	//==============================================================================
	// 현재 변환 행렬 반환.
	//==============================================================================
	/**
	 * @returns { TransformMatrix } 지금 변환 행렬. (Graphic 이 들고 고쳐 쓰므로 값을 남기려면 복제한다)
	 */
	getTransformMatrix() {
		return this.#transformMatrix;
	}

	//==============================================================================
	// 전역 투명도 설정.
	//==============================================================================
	/**
	 * @param { number } value 전역 투명도. (0 ~ 1 로 자른다)
	 */
	setGlobalAlpha(value) {
		this.#globalAlpha = Math.clamp01(value);
	}

	//==============================================================================
	// 전역 투명도 반환.
	//==============================================================================
	/**
	 * @returns { number } 전역 투명도. (0 ~ 1)
	 */
	getGlobalAlpha() {
		return this.#globalAlpha;
	}

	//==============================================================================
	// 전역 투명도 곱셈 누적. (노드 트리의 투명도 상속용)
	//==============================================================================
	/**
	 * @param { number } value 곱할 투명도. (곱한 값은 0 ~ 1 로 자른다)
	 */
	multiplyGlobalAlpha(value) {
		this.#globalAlpha = Math.clamp01(this.#globalAlpha * value);
	}

	//==============================================================================
	// 블렌드 모드 설정. (SpriteBlendMode 문자열 수용, Canvas2D globalCompositeOperation 26 가지)
	// - 고정 블렌딩으로 되는 13 가지(포터 더프 연산자, lighter, multiply, screen)는 blendFunc 로 건다.
	// - 나머지 13 가지(overlay, darken, lighten, color-dodge, color-burn, hard-light, soft-light, difference, exclusion, hue, saturation, color, luminosity)는
	//   그리기마다 그릴 영역 아래를 떠 와 셰이더로 섞는다. 이 모드에서는 묶어 그리지 않고, 그리기 하나에 영역 복사 한 번과 드로우 콜 한 번이 든다.
	//   (바꿔 끼운 셰이더로 그릴 때는 덧그림 칸에 먼저 그리고 옮기므로 드로우 콜이 두 번)
	// - multiply 는 렌더 타겟(프레임버퍼를 묶은 동안)에 그릴 때만 셰이더로 섞는다. (getDrawShaderBlendModeIndex)
	// - 모르는 이름은 source-over 로 그린다.
	//==============================================================================
	/**
	 * @param { string } blendMode 블렌드 모드. (Canvas2D globalCompositeOperation 이름, 모르는 이름은 한 번 경고하고 source-over 로 그린다)
	 * @example <caption>더하기 섞기로 빛 겹치기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setBlendMode("lighter");
	 * 		graphic.setFillColor("rgba(255, 80, 80, 0.8)");
	 * 		graphic.drawCircle(Vector2.create(280, 180), 80);
	 * 		graphic.setFillColor("rgba(80, 80, 255, 0.8)");
	 * 		graphic.drawCircle(Vector2.create(360, 180), 80);
	 * 		graphic.setBlendMode("source-over");
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 * @exampleImage blend-modes.webp
	 */
	setBlendMode(blendMode) {
		if (blendMode !== this.#blendMode) {
			this.breakGeometryRecord();
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let blendFunction = this.#blendFunctionTable.get(blendMode);
		let shaderBlendModeIndex = 0;
		if (!blendFunction) {
			if (SHADER_BLEND_MODE_INDEX_TABLE.has(blendMode)) {
				shaderBlendModeIndex = SHADER_BLEND_MODE_INDEX_TABLE.get(blendMode);
			}
			else if (!this.#warnedBlendModes.has(blendMode)) {
				this.#warnedBlendModes.add(blendMode);
				console.warn(`Graphic: unknown blend mode "${blendMode}", drawing with "source-over".`);
			}

			// 셰이더로 섞은 색은 source-over 로 합성한다.
			blendFunction = this.#blendFunctionTable.get("source-over");
		}

		// 블렌드가 바뀌면 그 전에 쌓인 것을 먼저 그린다.
		if (blendMode !== this.#blendMode) {
			this.flushBatch();
		}
		this.#blendMode = blendMode;
		this.#shaderBlendModeIndex = shaderBlendModeIndex;
		webGL2RenderingContext.blendFunc(blendFunction[0], blendFunction[1]);
	}

	//==============================================================================
	// 블렌드 모드 반환.
	//==============================================================================
	/**
	 * @returns { string } 블렌드 모드. (프레임마다 "source-over" 로 돌아간다)
	 */
	getBlendMode() {
		return this.#blendMode;
	}

	//==============================================================================
	// 이번 그리기의 셰이더 섞기 번호. (0 이면 고정 블렌딩)
	// - multiply 는 기본 프레임버퍼에서는 고정 블렌딩으로 그리고(묶어 그리기도 그대로), 렌더 타겟에 그릴 때만 셰이더로 섞는다. (MULTIPLY_SHADER_BLEND_MODE_INDEX)
	//==============================================================================
	/**
	 * @private
	 * @returns { number }
	 */
	getDrawShaderBlendModeIndex() {
		if (this.#blendMode !== "multiply") {
			return this.#shaderBlendModeIndex;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		if (framebuffer === null) {
			return 0;
		}
		return MULTIPLY_SHADER_BLEND_MODE_INDEX;
	}

	//==============================================================================
	// 셰이더 섞기의 합성 계수로 바꾸거나 되돌리기. (셰이더로 섞은 색은 source-over 로 합성한다)
	// - 셰이더로만 섞는 13 가지는 setBlendMode 가 이미 source-over 계수를 걸어 두므로 그대로 둔다.
	//   multiply 는 고정 블렌딩 계수가 걸려 있어, 렌더 타겟에서 셰이더로 섞는 동안만 source-over 로 바꾸고(isShaderBlending 이 true) 다 그린 뒤 되돌린다.
	//==============================================================================
	/**
	 * @private
	 * @param { boolean } isShaderBlending
	 */
	applyShaderBlendCompositeFunction(isShaderBlending) {
		const blendMode = this.#blendMode;
		if (blendMode !== "multiply") {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const blendFunction = isShaderBlending ? this.#blendFunctionTable.get("source-over") : this.#blendFunctionTable.get(blendMode);
		webGL2RenderingContext.blendFunc(blendFunction[0], blendFunction[1]);
	}

	//==============================================================================
	// 이미지 틴트 색상 설정. (null 이면 해제)
	// - 이미지 실루엣(알파) 안쪽에만 tint.alpha 비율로 색을 덮는다.
	//==============================================================================
	/**
	 * @param { Color | null } color 틴트 색. (사본을 둔다, Color 가 아니면 해제)
	 */
	setImageTintColor(color) {
		if (color instanceof Color) {
			this.#imageTintColor = color.clone();
		}
		else {
			this.#imageTintColor = null;
		}
	}

	//==============================================================================
	// 이미지 틴트 색상 반환.
	//==============================================================================
	/**
	 * @returns { Color | null } 틴트 색. (없으면 null)
	 */
	getImageTintColor() {
		return this.#imageTintColor;
	}

	//==============================================================================
	// 색상 설정.
	//==============================================================================
	/**
	 * @param { Color | string } color 채우기 색. (Color 나 "#rrggbb(aa)", "rgb(a)(...)" 글, 거짓 값이면 바꾸지 않는다)
	 */
	setFillColor(color) {
		color = Color.from(color);
		if (color) {
			this.#fillColor = parseColorValue(color);
		}
	}

	//==============================================================================
	// 채우기 색상 반환.
	//==============================================================================
	/**
	 * @returns { Color } 채우기 색. (처음은 검정)
	 */
	getFillColor() {
		return this.#fillColor;
	}

	//==============================================================================
	// 색상 설정.
	//==============================================================================
	/**
	 * @param { Color | string } color 선 색. (Color 나 "#rrggbb(aa)", "rgb(a)(...)" 글, 거짓 값이면 바꾸지 않는다)
	 */
	setStrokeColor(color) {
		color = Color.from(color);
		if (color) {
			this.#strokeColor = parseColorValue(color);
		}
	}

	//==============================================================================
	// 선 색상 반환.
	//==============================================================================
	/**
	 * @returns { Color } 선 색. (처음은 검정)
	 */
	getStrokeColor() {
		return this.#strokeColor;
	}

	//==============================================================================
	// 버텍스 데이터에 쿼드(삼각형 2개, 버텍스 6개) 기록.
	// - 기록 후의 오프셋(플로트 단위)을 반환.
	//==============================================================================
	/**
	 * @param { number } offset 적기 시작할 자리. (플로트 단위)
	 * @param { number } leftX 왼쪽 X.
	 * @param { number } topY 위 Y.
	 * @param { number } rightX 오른쪽 X.
	 * @param { number } bottomY 아래 Y.
	 * @param { number } leftU 왼쪽 U. (0 ~ 1)
	 * @param { number } topV 위 V. (0 ~ 1)
	 * @param { number } rightU 오른쪽 U. (0 ~ 1)
	 * @param { number } bottomV 아래 V. (0 ~ 1)
	 * @returns { number } 적은 뒤의 자리. (플로트 단위, offset 에 24 를 더한 값)
	 */
	writeQuad(offset, leftX, topY, rightX, bottomY, leftU, topV, rightU, bottomV) {
		const vertexData = this.getVertexData();
		vertexData[offset++] = leftX;
		vertexData[offset++] = topY;
		vertexData[offset++] = leftU;
		vertexData[offset++] = topV;
		vertexData[offset++] = rightX;
		vertexData[offset++] = topY;
		vertexData[offset++] = rightU;
		vertexData[offset++] = topV;
		vertexData[offset++] = leftX;
		vertexData[offset++] = bottomY;
		vertexData[offset++] = leftU;
		vertexData[offset++] = bottomV;
		vertexData[offset++] = leftX;
		vertexData[offset++] = bottomY;
		vertexData[offset++] = leftU;
		vertexData[offset++] = bottomV;
		vertexData[offset++] = rightX;
		vertexData[offset++] = topY;
		vertexData[offset++] = rightU;
		vertexData[offset++] = topV;
		vertexData[offset++] = rightX;
		vertexData[offset++] = bottomY;
		vertexData[offset++] = rightU;
		vertexData[offset++] = bottomV;
		return offset;
	}

	//==============================================================================
	// 기록된 버텍스 출력. (모든 드로우가 수렴하는 단일 지점, 추후 배칭 삽입 지점)
	//==============================================================================
	/**
	 * @param { number } vertexCount 그릴 정점 수. (getVertexData 에 적은 것, 0 이하면 그리지 않는다)
	 * @param { WebGLTexture } texture 쓸 텍스처.
	 * @param { Color } color 곱할 색.
	 * @example <caption>정점을 직접 적어 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Color } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const floatCount = graphic.writeQuad(0, 100, 100, 300, 200, 0, 0, 1, 1);
	 * 		const whiteTexture = graphic.getWhiteTexture();
	 * 		const color = Color.createFromHEX("#ff00ff");
	 * 		graphic.drawVertices(floatCount / 4, whiteTexture, color);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawVertices(vertexCount, texture, color) {
		if (vertexCount <= 0) {
			return;
		}

		// 셰이더 섞기 모드는 그리기마다 그 아래를 떠 와 섞으므로 묶지 않는다. (스텐실에 자르기 영역을 적을 때는 색을 쓰지 않으므로 그냥 그린다)
		const shaderBlendModeIndex = this.#isStencilRecording ? 0 : this.getDrawShaderBlendModeIndex();
		const isShaderBlendDraw = shaderBlendModeIndex > 0;

		// 묶어 그리기가 켜져 있으면 쌓아 두었다가 텍스처나 상태가 바뀔 때 한 번에 그린다. (바꿔 끼운 셰이더는 제 유니폼을 쓰므로 바로 그린다)
		if (this.#isBatchingEnabled && this.#shaderProgramOverride === null && !isShaderBlendDraw && vertexCount <= BATCH_VERTEX_CAPACITY) {
			this.appendSpriteBatch(vertexCount, texture, color);
			return;
		}
		this.breakGeometryRecord();
		this.flushBatch();
		this.applyDrawState();
		this.bindDefaultVertexArray();

		// 묶지 않고 그리는 것에는 셰이더 자르기를 가위로 건다. (화소 가운데 기준이 같아 결과가 같다)
		this.applyClipScissor();
		if (isShaderBlendDraw) {
			this.applyShaderBlendCompositeFunction(true);
			this.drawVerticesWithShaderBlend(vertexCount, texture, color, shaderBlendModeIndex);
			this.applyShaderBlendCompositeFunction(false);
			this.releaseClipScissor();
			return;
		}

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderProgram = this.getShaderProgram();

		// 버텍스 업로드. bufferSubData 로 덮어쓰지 않고, 쓸 만큼만 새 저장소를 잡으며 올린다. (고아 처리)
		// 드로우 콜마다 같은 버퍼를 오프셋 0 부터 덮어쓰면 GPU 가 지난 콜의 데이터를 아직 읽는 중이라,
		// 사파리(ANGLE → Metal)는 콜마다 CPU 를 세워 GPU 가 끝나기를 기다린다. 드로우 콜 45, 정점 1000 남짓에도
		// 아이폰 10 fps, 맥 22 fps 가 나오고 크롬만 멀쩡한 증상이 이것이다. (크롬은 드라이버가 알아서 복사해 넘긴다)
		// bufferData 는 부를 때마다 새 저장소를 만들어 지난 콜과 겹치지 않고, 브라우저가 저장소를 돌려쓰므로 할당 비용은 작다.
		const vertexData = this.getVertexData();
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, vertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, vertexCount * FLOATS_PER_VERTEX);

		// 유니폼 업로드. (묶어 그리기와 파티클 그리기는 제 프로그램을 쓰고 되돌리지 않으므로, 여기서 이 프로그램을 쓰게 한다)
		this.useShaderProgram(shaderProgram);
		this.uploadDrawUniforms(shaderProgram, color);

		// 텍스처 바인드 및 출력.
		this.bindTexture(texture);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, vertexCount);
		this.#drawCallCount += 1;
		this.#drawVertexCount += vertexCount;
		this.releaseClipScissor();
	}

	//==============================================================================
	// 기록된 버텍스를 셰이더 섞기로 출력. (drawVertices 가 셰이더 섞기 모드에서 부른다)
	// - 그릴 영역(정점의 경계 상자)만 지금 프레임버퍼에서 떠 온 뒤 섞기 셰이더로 그린다.
	// - 바꿔 끼운 셰이더(ShaderSprite 등)는 섞기 함수를 모르므로, 그 셰이더로 덧그림 칸에 먼저 그리고 그 칸을 섞기 셰이더로 옮긴다.
	//   덧그림 칸에는 스텐실이 없어 자르기는 옮겨 그릴 때 걸린다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 * @param { Color } color
	 * @param { number } shaderBlendModeIndex
	 */
	drawVerticesWithShaderBlend(vertexCount, texture, color, shaderBlendModeIndex) {
		const vertexData = this.getVertexData();
		const backdropRect = this.#backdropRect;
		const isVisible = this.measureBackdropRect(vertexData, FLOATS_PER_VERTEX, 0, vertexCount, backdropRect);
		if (!isVisible) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		this.copyBackdrop(framebuffer, backdropRect);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, vertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, vertexCount * FLOATS_PER_VERTEX);

		const shaderProgramOverride = this.#shaderProgramOverride;
		if (shaderProgramOverride === null) {
			this.drawWithBlendShaderProgram(vertexCount, texture, color, shaderBlendModeIndex);
			return;
		}

		// 바꿔 끼운 셰이더로 덧그림 칸의 그릴 영역을 비우고 그린다.
		const layerTarget = this.ensureLayerTarget(framebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, layerTarget.framebuffer);
		webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.scissor(backdropRect.x, backdropRect.y, backdropRect.width, backdropRect.height);
		webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, TRANSPARENT_CLEAR_VALUE_LIST);
		// 비운 가위를 셰이더 자르기 가위로 되돌린다. (자르기가 없으면 가위를 끈다)
		// 떠 오기는 가위에 잘려 자르기 안만 떠 왔으므로, 옮겨 섞을 때 가위가 없으면 자르기 밖을 낡은 떠 온 값으로 덮는다.
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		this.#isClipScissorEnabled = false;
		this.applyClipScissor();
		this.useShaderProgram(shaderProgramOverride);
		this.uploadDrawUniforms(shaderProgramOverride, color);
		this.bindTexture(texture);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, vertexCount);
		this.#drawCallCount += 1;
		this.#drawVertexCount += vertexCount;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);

		// 덧그림 칸의 그릴 영역을 단위 행렬, 흰색, 틴트 없이 섞어 옮긴다. (칸은 화면과 같은 크기라 디바이스 픽셀 그대로 짚는다)
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		const leftX = backdropRect.x;
		const rightX = backdropRect.x + backdropRect.width;
		const topY = viewportHeight - (backdropRect.y + backdropRect.height);
		const bottomY = viewportHeight - backdropRect.y;
		const layerVertexCount = this.writeQuad(0, leftX, topY, rightX, bottomY, leftX / viewportWidth, (viewportHeight - topY) / viewportHeight, rightX / viewportWidth, (viewportHeight - bottomY) / viewportHeight) / FLOATS_PER_VERTEX;
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, vertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, layerVertexCount * FLOATS_PER_VERTEX);
		const transformMatrix = this.#transformMatrix;
		const globalAlpha = this.#globalAlpha;
		const imageTintColor = this.#imageTintColor;
		this.#transformMatrix = this.#identityTransformMatrix;
		this.#globalAlpha = 1.0;
		this.#imageTintColor = null;
		const whiteColor = this.getWhiteColor();
		this.drawWithBlendShaderProgram(layerVertexCount, layerTarget.texture, whiteColor, shaderBlendModeIndex);
		this.#transformMatrix = transformMatrix;
		this.#globalAlpha = globalAlpha;
		this.#imageTintColor = imageTintColor;
	}

	//==============================================================================
	// 올려 둔 버텍스를 섞기 셰이더로 그리기. (그릴 영역 아래는 이미 떠 와 1 번 유닛에 묶여 있다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 * @param { Color } color
	 * @param { number } shaderBlendModeIndex
	 */
	drawWithBlendShaderProgram(vertexCount, texture, color, shaderBlendModeIndex) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const blendShaderProgram = this.ensureBlendShaderProgram();
		this.useShaderProgram(blendShaderProgram);
		const projectionMatrixLocation = blendShaderProgram.getUniformLocation("projectionMatrix");
		webGL2RenderingContext.uniformMatrix3fv(projectionMatrixLocation, false, this.#projectionMatrixArray);
		const blendModeIndexLocation = blendShaderProgram.getUniformLocation("blendModeIndex");
		webGL2RenderingContext.uniform1i(blendModeIndexLocation, shaderBlendModeIndex);
		this.uploadDrawUniforms(blendShaderProgram, color);
		this.bindTexture(texture);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, vertexCount);
		this.#drawCallCount += 1;
		this.#drawVertexCount += vertexCount;
	}

	//==============================================================================
	// 정점들이 덮는 영역을 떠 올 영역으로 적기. (지금 변환으로 옮긴 경계 상자를 픽셀 경계로 넓히고 화면으로 자른다)
	// - 적는 영역은 GL 픽셀(왼쪽 아래 원점)이다. 화면에 걸치지 않으면 false.
	//==============================================================================
	/**
	 * @private
	 * @param { Float32Array } vertexData
	 * @param { number } floatsPerVertex
	 * @param { number } firstVertexIndex
	 * @param { number } vertexCount
	 * @param { object } backdropRect
	 * @returns { boolean }
	 */
	measureBackdropRect(vertexData, floatsPerVertex, firstVertexIndex, vertexCount, backdropRect) {
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		let minimumX = System.Infinity;
		let minimumY = System.Infinity;
		let maximumX = -System.Infinity;
		let maximumY = -System.Infinity;
		let offset = firstVertexIndex * floatsPerVertex;
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const positionX = vertexData[offset];
			const positionY = vertexData[offset + 1];
			const deviceX = matrixA * positionX + matrixC * positionY + matrixE;
			const deviceY = matrixB * positionX + matrixD * positionY + matrixF;
			minimumX = System.Math.min(minimumX, deviceX);
			minimumY = System.Math.min(minimumY, deviceY);
			maximumX = System.Math.max(maximumX, deviceX);
			maximumY = System.Math.max(maximumY, deviceY);
			offset += floatsPerVertex;
		}
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		const leftX = System.Math.max(0, System.Math.floor(minimumX));
		const topY = System.Math.max(0, System.Math.floor(minimumY));
		const rightX = System.Math.min(viewportWidth, System.Math.ceil(maximumX));
		const bottomY = System.Math.min(viewportHeight, System.Math.ceil(maximumY));
		if (!(rightX > leftX && bottomY > topY)) {
			return false;
		}
		backdropRect.x = leftX;
		backdropRect.y = viewportHeight - bottomY;
		backdropRect.width = rightX - leftX;
		backdropRect.height = bottomY - topY;
		return true;
	}

	//==============================================================================
	// 그릴 영역 아래 떠 오기. (지금 프레임버퍼의 그 영역을 같은 형식, 같은 자리의 칸에 blitFramebuffer 로 옮기고 1 번 유닛에 묶는다)
	// - 같은 자리로 옮기므로 멀티샘플 기본 프레임버퍼(안티에일리어싱)에서도 된다. copyTexSubImage2D 는 멀티샘플에서 안 된다.
	// - 렌더 타겟에 그리는 중이어도 그 색 텍스처를 바로 읽지 않고 떠 온다. 그리는 대상의 텍스처를 셰이더가 읽으면 피드백 루프라 WebGL 이 그리기를 막는다.
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @param { object } backdropRect
	 */
	copyBackdrop(framebuffer, backdropRect) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const backdropTarget = this.ensureBackdropTarget(framebuffer);
		const leftX = backdropRect.x;
		const bottomY = backdropRect.y;
		const rightX = backdropRect.x + backdropRect.width;
		const topY = backdropRect.y + backdropRect.height;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, backdropTarget.framebuffer);
		webGL2RenderingContext.blitFramebuffer(leftX, bottomY, rightX, topY, leftX, bottomY, rightX, topY, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		if (!this.#webGLStateCache.isTextureBound(webGL2RenderingContext.TEXTURE1, webGL2RenderingContext.TEXTURE_2D, backdropTarget.texture)) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE1);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, backdropTarget.texture);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		}
	}

	//==============================================================================
	// 프레임버퍼의 색 텍스처 형식 읽기. (기본 프레임버퍼는 alpha: false 라 RGB8, 렌더 타겟은 RGBA8 이나 실수 RGBA16F / RGBA32F)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @returns { number }
	 */
	readFramebufferFormat(framebuffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const attachment = framebuffer === null ? webGL2RenderingContext.BACK : webGL2RenderingContext.COLOR_ATTACHMENT0;
		const componentType = webGL2RenderingContext.getFramebufferAttachmentParameter(webGL2RenderingContext.FRAMEBUFFER, attachment, webGL2RenderingContext.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE);
		if (componentType === webGL2RenderingContext.FLOAT) {
			const redSize = webGL2RenderingContext.getFramebufferAttachmentParameter(webGL2RenderingContext.FRAMEBUFFER, attachment, webGL2RenderingContext.FRAMEBUFFER_ATTACHMENT_RED_SIZE);
			return redSize > 16 ? webGL2RenderingContext.RGBA32F : webGL2RenderingContext.RGBA16F;
		}
		const alphaSize = webGL2RenderingContext.getFramebufferAttachmentParameter(webGL2RenderingContext.FRAMEBUFFER, attachment, webGL2RenderingContext.FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE);
		return alphaSize > 0 ? webGL2RenderingContext.RGBA8 : webGL2RenderingContext.RGB8;
	}

	//==============================================================================
	// 그릴 영역 아래를 떠 올 칸 준비. (지금 프레임버퍼와 같은 형식, 화면과 같은 크기. 형식마다 하나, 크기가 바뀌면 다시 만든다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @returns { object }
	 */
	ensureBackdropTarget(framebuffer) {
		let internalFormat = this.#framebufferFormatTable.get(framebuffer);
		if (internalFormat === undefined) {
			internalFormat = this.readFramebufferFormat(framebuffer);
			// 알파 없는 캔버스라도 RGB8 칸으로 옮기기를 막는 기기가 있어 처음 한 번 옮겨 보고 막히면 RGBA8 로 떠 온다.
			// 형식 표는 프레임마다 잊지만 이 답은 캔버스가 바뀌지 않으니 기억한다. (getError 는 GPU 를 기다린다) 엔진 화면 판과 렌더 타겟은 형식이 같은 칸이라 늘 된다.
			if (internalFormat === this.getWebGL2RenderingContext().RGB8 && framebuffer === null && this.#webGLStateCache.getScreenFramebuffer() === null) {
				if (this.#isCanvasBlitToRgb8Allowed === null) {
					this.#isCanvasBlitToRgb8Allowed = this.isBlitToFormatAllowed(framebuffer, internalFormat);
				}
				if (!this.#isCanvasBlitToRgb8Allowed) {
					internalFormat = this.getWebGL2RenderingContext().RGBA8;
				}
			}
			this.#framebufferFormatTable.set(framebuffer, internalFormat);
		}
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		let backdropTarget = this.#backdropTargetTable.get(internalFormat);
		if (backdropTarget === undefined || backdropTarget.width !== viewportWidth || backdropTarget.height !== viewportHeight) {
			if (backdropTarget !== undefined) {
				this.destroyOffscreenTarget(backdropTarget);
			}
			backdropTarget = this.createOffscreenTarget(framebuffer, internalFormat, viewportWidth, viewportHeight);
			this.#backdropTargetTable.set(internalFormat, backdropTarget);
		}
		return backdropTarget;
	}

	//==============================================================================
	// 프레임버퍼를 그 형식의 칸으로 blitFramebuffer 할 수 있는지. (1 화소 칸에 옮겨 보고 GL 오류를 읽는다, 컨텍스트마다 처음 한 번)
	// - 알파 없는 멀티샘플 기본 프레임버퍼(alpha: false, antialias)를 RGB8 칸으로 푸는 옮기기를 맥 인텔 GPU 의 ANGLE Metal(크롬 159, UHD Graphics 630)이
	//   INVALID_OPERATION 으로 막는다. (RGBA8 칸은 된다) 막히면 칸이 비어 뒤 흐림이 검은 판을 흐렸다.
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @param { number } internalFormat
	 * @returns { boolean }
	 */
	isBlitToFormatAllowed(framebuffer, internalFormat) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (let errorIndex = 0; errorIndex < 8 && webGL2RenderingContext.getError() !== webGL2RenderingContext.NO_ERROR; ++errorIndex) {
			// 앞서 쌓인 오류를 비운다.
		}
		const probeTarget = this.createOffscreenTarget(framebuffer, internalFormat, 1, 1);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, probeTarget.framebuffer);
		webGL2RenderingContext.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, webGL2RenderingContext.COLOR_BUFFER_BIT, webGL2RenderingContext.NEAREST);
		const isAllowed = webGL2RenderingContext.getError() === webGL2RenderingContext.NO_ERROR;
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		this.destroyOffscreenTarget(probeTarget);
		return isAllowed;
	}

	//==============================================================================
	// 바꿔 끼운 셰이더로 먼저 그려 둘 덧그림 칸 준비. (화면과 같은 크기, 크기가 바뀌면 다시 만든다)
	// - 실수 색을 그릴 수 있으면(EXT_color_buffer_float) RGBA16F 로 만든다. RGBA8 이면 옮길 때 프리멀티플라이드를 되돌리며 알파가 작은 가장자리의 색이 8 비트로 뭉개져,
	//   color-dodge, color-burn, hue 처럼 나눗셈이 든 섞기가 바꿔 끼우지 않은 그리기와 15 단계까지 달라졌다. (RGBA16F 는 거의 2 단계 안)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @returns { object }
	 */
	ensureLayerTarget(framebuffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		let layerTarget = this.#layerTarget;
		if (layerTarget === null || layerTarget.width !== viewportWidth || layerTarget.height !== viewportHeight) {
			if (layerTarget !== null) {
				this.destroyOffscreenTarget(layerTarget);
			}
			const colorBufferFloatExtension = webGL2RenderingContext.getExtension("EXT_color_buffer_float");
			const internalFormat = colorBufferFloatExtension ? webGL2RenderingContext.RGBA16F : webGL2RenderingContext.RGBA8;
			layerTarget = this.createOffscreenTarget(framebuffer, internalFormat, viewportWidth, viewportHeight);
			this.#layerTarget = layerTarget;
		}
		return layerTarget;
	}

	//==============================================================================
	// 오프스크린 칸 만들기. (색 텍스처 하나를 붙인 프레임버퍼, 거르기 NEAREST. 만든 뒤 framebuffer 를 다시 묶는다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @param { number } internalFormat
	 * @param { number } width
	 * @param { number } height
	 * @returns { object }
	 */
	createOffscreenTarget(framebuffer, internalFormat, width, height) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let pixelFormat = webGL2RenderingContext.RGBA;
		let pixelType = webGL2RenderingContext.UNSIGNED_BYTE;
		if (internalFormat === webGL2RenderingContext.RGB8) {
			pixelFormat = webGL2RenderingContext.RGB;
		}
		else if (internalFormat === webGL2RenderingContext.RGBA16F) {
			pixelType = webGL2RenderingContext.HALF_FLOAT;
		}
		else if (internalFormat === webGL2RenderingContext.RGBA32F) {
			pixelType = webGL2RenderingContext.FLOAT;
		}
		const texture = webGL2RenderingContext.createTexture();
		this.bindTexture(texture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, width, height, 0, pixelFormat, pixelType, null);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		const targetFramebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, targetFramebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		return { texture: texture, framebuffer: targetFramebuffer, width: width, height: height };
	}

	//==============================================================================
	// 오프스크린 칸 지우기. (지운 텍스처를 묶었다고 기억하면 잊는다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } offscreenTarget
	 */
	destroyOffscreenTarget(offscreenTarget) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.deleteFramebuffer(offscreenTarget.framebuffer);
		webGL2RenderingContext.deleteTexture(offscreenTarget.texture);
	}

	//==============================================================================
	// 섞기 셰이더 프로그램 준비. (기본 버텍스 셰이더, 어트리뷰트 위치를 기본 프로그램과 같게 고정해 기본 버텍스 어레이를 같이 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { ShaderProgram }
	 */
	ensureBlendShaderProgram() {
		if (this.#blendShaderProgram) {
			return this.#blendShaderProgram;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderProgram = this.#shaderProgram;
		const attributeLocationTable = {
			vertexPosition: shaderProgram.getAttributeLocation("vertexPosition"),
			vertexTextureCoordinate: shaderProgram.getAttributeLocation("vertexTextureCoordinate"),
		};
		const blendShaderProgram = new ShaderProgram(webGL2RenderingContext, VERTEXSHADER_SOURCE, BLEND_FRAGMENTSHADER_SOURCE, attributeLocationTable);
		this.useShaderProgram(blendShaderProgram);
		this.applyBlendTextureUnits(blendShaderProgram);
		this.#blendShaderProgram = blendShaderProgram;
		return blendShaderProgram;
	}

	//==============================================================================
	// 파티클 섞기 셰이더 프로그램 준비. (파티클 버텍스 셰이더, 어트리뷰트 위치를 파티클 프로그램과 같게 고정해 파티클 버텍스 어레이를 같이 쓴다)
	//==============================================================================
	/**
	 * @private
	 * @returns { ShaderProgram }
	 */
	ensureParticleBlendShaderProgram() {
		if (this.#particleBlendShaderProgram) {
			return this.#particleBlendShaderProgram;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const particleShaderProgram = this.#particleShaderProgram;
		const attributeLocationTable = {
			vertexPosition: particleShaderProgram.getAttributeLocation("vertexPosition"),
			vertexTextureCoordinate: particleShaderProgram.getAttributeLocation("vertexTextureCoordinate"),
			vertexColor: particleShaderProgram.getAttributeLocation("vertexColor"),
		};
		const particleBlendShaderProgram = new ShaderProgram(webGL2RenderingContext, PARTICLE_VERTEXSHADER_SOURCE, PARTICLE_BLEND_FRAGMENTSHADER_SOURCE, attributeLocationTable);
		this.useShaderProgram(particleBlendShaderProgram);
		this.applyBlendTextureUnits(particleBlendShaderProgram);
		this.#particleBlendShaderProgram = particleBlendShaderProgram;
		return particleBlendShaderProgram;
	}

	//==============================================================================
	// 사용 중인 섞기 셰이더 프로그램에 텍스처 유닛(그릴 그림 0 번, 떠 온 아래 1 번)과 밉맵 단계 보정 걸기.
	//==============================================================================
	/**
	 * @private
	 * @param { ShaderProgram } shaderProgram
	 */
	applyBlendTextureUnits(shaderProgram) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const mainTextureLocation = shaderProgram.getUniformLocation("mainTexture");
		webGL2RenderingContext.uniform1i(mainTextureLocation, 0);
		const backdropTextureLocation = shaderProgram.getUniformLocation("backdropTexture");
		webGL2RenderingContext.uniform1i(backdropTextureLocation, 1);
		this.applyImageMipmapBias(shaderProgram);
	}

	//==============================================================================
	// 드로우 콜 하나의 유니폼 업로드. (drawVertices 가 부른다)
	// - 유니폼 자리는 셰이더 프로그램이 바뀔 때만 다시 찾는다.
	// - 기본 프로그램의 틴트와 전역 투명도는 지난번에 올린 값과 같으면 다시 올리지 않는다. (프레임 시작과 프로그램이 바뀔 때 잊는다)
	// - 바꿔 끼운 셰이더 프로그램에는 늘 올린다.
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 올릴 셰이더 프로그램.
	 * @param { Color } color mainColor 로 올릴 색.
	 */
	uploadDrawUniforms(shaderProgram, color) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (shaderProgram !== this.#uniformLocationProgram) {
			this.#uniformLocationProgram = shaderProgram;
			this.#modelMatrixLocation = shaderProgram.getUniformLocation("modelMatrix");
			this.#mainColorLocation = shaderProgram.getUniformLocation("mainColor");
			this.#tintColorLocation = shaderProgram.getUniformLocation("tintColor");
			this.#globalAlphaLocation = shaderProgram.getUniformLocation("globalAlpha");
			this.#isUploadedUniformKnown = false;
		}

		this.#transformMatrix.writeToFloat32Array(this.#modelMatrixArray);
		webGL2RenderingContext.uniformMatrix3fv(this.#modelMatrixLocation, false, this.#modelMatrixArray);
		webGL2RenderingContext.uniform4f(this.#mainColorLocation, color.red, color.green, color.blue, color.alpha);

		// 틴트. (없으면 0, 0, 0, 0)
		const imageTintColor = this.getImageTintColor();
		let tintRed = 0;
		let tintGreen = 0;
		let tintBlue = 0;
		let tintAlpha = 0;
		if (imageTintColor) {
			tintRed = imageTintColor.red;
			tintGreen = imageTintColor.green;
			tintBlue = imageTintColor.blue;
			tintAlpha = imageTintColor.alpha;
		}
		const globalAlpha = this.getGlobalAlpha();

		const isDefaultProgram = shaderProgram === this.#shaderProgram;
		const isUploadedUniformKnown = isDefaultProgram && this.#isUploadedUniformKnown;
		const uploadedTintColorValueList = this.#uploadedTintColorValueList;
		const isSameTintColor = isUploadedUniformKnown && uploadedTintColorValueList[0] === tintRed && uploadedTintColorValueList[1] === tintGreen && uploadedTintColorValueList[2] === tintBlue && uploadedTintColorValueList[3] === tintAlpha;
		if (!isSameTintColor) {
			webGL2RenderingContext.uniform4f(this.#tintColorLocation, tintRed, tintGreen, tintBlue, tintAlpha);
		}
		const isSameGlobalAlpha = isUploadedUniformKnown && this.#uploadedGlobalAlpha === globalAlpha;
		if (!isSameGlobalAlpha) {
			webGL2RenderingContext.uniform1f(this.#globalAlphaLocation, globalAlpha);
		}

		if (isDefaultProgram) {
			uploadedTintColorValueList[0] = tintRed;
			uploadedTintColorValueList[1] = tintGreen;
			uploadedTintColorValueList[2] = tintBlue;
			uploadedTintColorValueList[3] = tintAlpha;
			this.#uploadedGlobalAlpha = globalAlpha;
			this.#isUploadedUniformKnown = true;
		}
	}

	//==============================================================================
	// 기본 GL 자원 짓기. (기본 셰이더 프로그램, 버텍스 어레이와 버퍼, 흰 텍스처)
	// - 생성자와 컨텍스트를 되살린 뒤에 같이 쓴다.
	//==============================================================================
	/**
	 * @private
	 * @param { WebGL2RenderingContext } webGL2RenderingContext
	 */
	createCoreResources(webGL2RenderingContext) {
		// 셰이더 프로그램.
		this.#shaderProgram = new ShaderProgram(webGL2RenderingContext, VERTEXSHADER_SOURCE, FRAGMENTSHADER_SOURCE);
		this.#shaderProgramOverride = null;

		// 버텍스 어레이 / 버텍스 버퍼. (스트리밍, 인터리브 x/y/u/v)
		this.#vertexData = new Float32Array(VERTEX_CAPACITY * FLOATS_PER_VERTEX);
		this.#vertexArray = webGL2RenderingContext.createVertexArray();
		this.#vertexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindVertexArray(this.#vertexArray);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexData.byteLength, webGL2RenderingContext.DYNAMIC_DRAW);
		const shaderProgram = this.getShaderProgram();
		const vertexPositionLocation = shaderProgram.getAttributeLocation("vertexPosition");
		const vertexTextureCoordinateLocation = shaderProgram.getAttributeLocation("vertexTextureCoordinate");
		const strideBytes = FLOATS_PER_VERTEX * 4;
		webGL2RenderingContext.enableVertexAttribArray(vertexPositionLocation);
		webGL2RenderingContext.vertexAttribPointer(vertexPositionLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 0);
		webGL2RenderingContext.enableVertexAttribArray(vertexTextureCoordinateLocation);
		webGL2RenderingContext.vertexAttribPointer(vertexTextureCoordinateLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 8);
		webGL2RenderingContext.bindVertexArray(null);

		// 단색 도형용 1x1 흰색 텍스처.
		this.#whiteTexture = webGL2RenderingContext.createTexture();
		this.bindTexture(this.#whiteTexture);
		const whitePixel = new Uint8Array([255, 255, 255, 255]);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA, 1, 1, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, whitePixel);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
	}

	//==============================================================================
	// 컨텍스트를 되살린 뒤 엔진 자원 다시 짓기. (잃은 컨텍스트의 객체는 모두 죽었다)
	// - 기본 자원은 다시 짓고, 지연 생성 자원은 비워 다음에 쓸 때 짓게 하고, 그림 텍스처와 글자 아틀라스는 새 캐시로 바꿔 다시 올린다.
	//==============================================================================
	/**
	 * @private
	 * @param { WebGL2RenderingContext } webGL2RenderingContext
	 */
	restoreContextResources(webGL2RenderingContext) {
		this.#resolvedShaderProgramTable.clear();
		this.createCoreResources(webGL2RenderingContext);
		this.#particleShaderProgram = null;
		this.#particleVertexArray = null;
		this.#particleVertexBuffer = null;
		this.#particleVertexData = null;
		this.#softDiscTexture = null;
		this.#batchShaderProgram = null;
		this.#batchVertexArray = null;
		this.#batchVertexBuffer = null;
		this.#batchVertexData = null;
		this.#batchVertexCount = 0;
		this.#blendShaderProgram = null;
		this.#particleBlendShaderProgram = null;
		this.#backdropTargetTable.clear();
		this.#framebufferFormatTable.clear();
		this.#isCanvasBlitToRgb8Allowed = null;
		this.#layerTarget = null;
		this.#backdropBlurRenderer = null;
		this.#opacityLayerStack = [];
		this.#opacityLayerTargetPool = [];
		this.#uniformLocationProgram = null;
		this.#isUploadedUniformKnown = false;
		this.#appliedViewportWidth = 0;
		this.#appliedViewportHeight = 0;
		const textureBinder = (texture) => {
			this.bindTexture(texture);
		};
		this.#imageTextureCache = new ImageTextureCache(webGL2RenderingContext, textureBinder);
		this.#dynamicAtlas = null;
		const beforeTextureOverwrite = () => {
			this.flushBatch();
		};
		this.#textStringTextureCache = new TextStringTextureCache(webGL2RenderingContext, textureBinder, beforeTextureOverwrite);

		// 고정 렌더 상태와 텍스처 유닛. (생성자와 같다)
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.blendFunc(webGL2RenderingContext.ONE, webGL2RenderingContext.ONE_MINUS_SRC_ALPHA);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		const shaderProgram = this.#shaderProgram;
		this.useShaderProgram(shaderProgram);
		webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("mainTexture"), 0);
		this.applyImageMipmapBias(shaderProgram);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		if (this.#isBatchingEnabled) {
			this.ensureSpriteBatchResources();
		}
	}

	//==============================================================================
	// 컨텍스트 잃음, 되살림 알리기. (엔진이 건 함수에, 그 함수의 예외는 알리고 넘어간다)
	//==============================================================================
	/**
	 * @private
	 * @param { string } event "lost" 나 "restored".
	 */
	notifyContextEvent(event) {
		if (this.#contextEventCallback === null) {
			return;
		}
		try {
			this.#contextEventCallback(event);
		}
		catch (error) {
			console.error(error);
		}
	}

	//==============================================================================
	// 컨텍스트 잃음, 되살림을 알릴 함수 걸기. (엔진이 건다)
	//==============================================================================
	/**
	 * @private
	 * @param { ((event: string) => void) | null } contextEventCallback "lost" 와 "restored" 를 받는 함수. (null 이면 끈다)
	 */
	setContextEventCallback(contextEventCallback) {
		this.#contextEventCallback = contextEventCallback;
	}

	//==============================================================================
	// WebGL 컨텍스트를 잃은 상태인지.
	//==============================================================================
	/**
	 * 컨텍스트를 잃은 동안 엔진은 그리지 않는다. 되살아나 엔진이 기본 자원을 다시 지으면 false 로 돌아간다.
	 * (webglcontextlost 이벤트로 세운 깃발이라 GL 에 묻지 않는다)
	 * @returns { boolean } 잃었으면 true.
	 * @example <caption>잃은 동안 게임이 하던 그리기를 건너뛰기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * engine.run(new Scene());
	 * if (!engine.getGraphic().isContextLost()) {
	 * 	console.log("draw");
	 * }
	 */
	isContextLost() {
		return this.#isContextLost;
	}

	//==============================================================================
	// GPU 메모리 셈 켜기. (개발용)
	//==============================================================================
	/**
	 * GPU 메모리 셈을 켠다. 켠 뒤에 지은 텍스처, 렌더버퍼, 버퍼부터 센다. (이미 켰으면 아무것도 하지 않는다)
	 * 켜기 전에는 GL 짓기 호출을 가로채지 않아 프레임 CPU 에 드는 값이 없다.
	 * 엔진이 처음 짓는 자원까지 세려면 EngineConfiguration.trackGpuMemory 를 true 로 둔다.
	 * @example <caption>GPU 메모리 셈 켜기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * engine.run(new Scene());
	 * engine.getGraphic().enableGpuMemoryTracking();
	 * console.log(engine.getGraphic().isGpuMemoryTrackingEnabled());
	 */
	enableGpuMemoryTracking() {
		if (this.#gpuMemoryTracker === null) {
			this.#gpuMemoryTracker = GpuMemoryTracker.attach(this.#webGL2RenderingContext);
		}
	}

	//==============================================================================
	// GPU 메모리 셈이 켜져 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켜져 있으면 true.
	 * @example <caption>GPU 메모리 셈이 켜져 있는지 읽기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * engine.run(new Scene());
	 * console.log(engine.getGraphic().isGpuMemoryTrackingEnabled());
	 */
	isGpuMemoryTrackingEnabled() {
		return this.#gpuMemoryTracker !== null;
	}

	//==============================================================================
	// GPU 메모리 읽기. (개발용)
	//==============================================================================
	/**
	 * 텍스처, 렌더버퍼, 버퍼가 쓰는 GPU 메모리를 종류별과 주인별로 읽는다. (형식과 크기로 셈한 이름값, 멀티샘플 렌더버퍼는 샘플 수를 곱한다)
	 * 셈이 꺼져 있으면 이 호출이 켜고, 그 뒤에 지은 것부터 센다. 처음부터 다 세려면 EngineConfiguration.trackGpuMemory 를 true 로 둔다.
	 * @returns { { totalBytes: number, canvasBytes: number, kindTable: object, ownerList: Array<{ owner: string, kind: string, count: number, bytes: number }> } }
	 * 합(캔버스 기본 프레임 버퍼 몫 포함), 캔버스 몫, 종류별 { count, bytes }, 주인별 몫(큰 것부터, 주인은 지은 호출 스택의 위쪽 세 칸).
	 * @example <caption>GPU 메모리 합과 가장 큰 주인 읽기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.trackGpuMemory = true;
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new Scene());
	 * const usage = engine.getGraphic().readGpuMemoryUsage();
	 * console.log(usage.totalBytes, usage.ownerList.length > 0 ? usage.ownerList[0].owner : "none");
	 */
	readGpuMemoryUsage() {
		this.enableGpuMemoryTracking();
		return this.#gpuMemoryTracker.readUsage();
	}

	//==============================================================================
	// 프레임 프로파일러 켜고 끄기. (개발용, Engine.setFrameProfilerEnabled 와 같다)
	//==============================================================================
	/**
	 * 엔진이 다음 프레임 첫머리에 건다. 끄면 GPU 질의를 지우고 모은 값을 버린다. 다시 켜면 처음부터 센다.
	 * 꺼져 있으면(기본) 엔진과 렌더러가 깃발 하나만 보고 지나가 프레임에 드는 일이 없다.
	 * @param { boolean } enabled 켤지. (true 일 때만 켠다)
	 * @example <caption>프레임 프로파일러 켜기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * engine.run(new Scene());
	 * engine.getGraphic().setFrameProfilerEnabled(true);
	 * console.log(engine.getGraphic().isFrameProfilerEnabled());
	 */
	setFrameProfilerEnabled(enabled) {
		this.#isFrameProfilerRequested = enabled === true;
	}

	//==============================================================================
	// 프레임 프로파일러가 켜져 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켜 달라고 했으면 true. (setFrameProfilerEnabled 의 값, 엔진이 거는 것은 다음 프레임 첫머리)
	 */
	isFrameProfilerEnabled() {
		return this.#isFrameProfilerRequested;
	}

	//==============================================================================
	// 프레임 프로파일 시작. (엔진이 프레임 첫머리에 부른다, 켜고 끄기를 걸고 켜져 있으면 프레임을 시작한다)
	//==============================================================================
	/**
	 * @private
	 * @returns { FrameProfiler | null } 켜져 있으면 프로파일러. (꺼져 있으면 null)
	 */
	beginFrameProfile() {
		if (this.#frameProfiler === null && !this.#isFrameProfilerRequested) {
			return null;
		}
		if (this.#isFrameProfilerRequested && this.#frameProfiler === null) {
			this.#frameProfiler = FrameProfiler.attach(this.#webGL2RenderingContext);
		}
		else if (!this.#isFrameProfilerRequested && this.#frameProfiler !== null) {
			FrameProfiler.detach(this.#webGL2RenderingContext);
			this.#frameProfiler = null;
			return null;
		}
		const timestamp = System.performance.now();
		this.#frameProfiler.beginFrame(timestamp);
		return this.#frameProfiler;
	}

	//==============================================================================
	// 이름 붙은 GPU 범위 열기. (프레임 프로파일러가 켜져 있을 때만 잰다, 꺼져 있으면 깃발 하나만 본다)
	//==============================================================================
	/**
	 * 닫을 때까지 GPU 가 그린 시간을 그 이름으로 모은다. 범위 안에서 범위를 열어도 된다. (안 범위 시간은 바깥 범위 total 에도 든다)
	 * 열고 닫기는 짝이 맞아야 하고 프레임 안에서 닫는다. (프레임 끝에 열린 범위는 엔진이 닫는다)
	 * 엔진이 이름을 붙인 범위: frame(엔진 프레임 전체), shadowMap, localShadowMap, toonDrawQueue, postProcess, backdropBlur(UI 뒤 흐림), statistics(정보창).
	 * @param { string } name 범위 이름.
	 * @example <caption>게임의 물 그리기를 범위로 재기</caption>
	 * import { Engine, EngineConfiguration, Scene, Rect, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.beginGpuScope("water");
	 * 		graphic.setFillColor("#3080c0");
	 * 		graphic.drawRect(Rect.create(0, 200, 640, 160));
	 * 		graphic.flushBatch();
	 * 		graphic.endGpuScope();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * engineConfiguration.useFrameProfiler = true;
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	beginGpuScope(name) {
		if (this.#frameProfiler !== null) {
			this.#frameProfiler.beginGpuScope(name);
		}
	}

	//==============================================================================
	// 이름 붙은 GPU 범위 닫기. (맨 안쪽 범위를 닫는다)
	//==============================================================================
	/**
	 * 묶어 그리기로 쌓인 것은 범위를 닫기 전에 flushBatch 로 내보내야 그 범위에 든다.
	 */
	endGpuScope() {
		if (this.#frameProfiler !== null) {
			this.#frameProfiler.endGpuScope();
		}
	}

	//==============================================================================
	// 프레임 프로파일 읽기. (개발용, Engine.readFrameProfile 과 같다)
	//==============================================================================
	/**
	 * @returns { object | null } 프레임 프로파일. (Engine.readFrameProfile 의 꼴, 꺼져 있거나 켠 뒤 엔진 프레임이 아직 돌지 않았으면 null)
	 */
	readFrameProfile() {
		if (this.#frameProfiler === null || !this.#isFrameProfilerRequested) {
			return null;
		}
		return this.#frameProfiler.readProfile();
	}

	//==============================================================================
	// 프레임 그리기 통계 시작.
	// - 엔진이 매 프레임 씬을 그리기 전에 부른다. 지난 프레임의 드로우 콜 / 정점 수를 넘겨 두고 이번 프레임 값을 비운다.
	// - 2D 경로(drawVertices, drawColoredQuads)만 센다. 3D 렌더러와 화면 효과 패스는 세지 않는다.
	//==============================================================================
	beginFrameStatistics() {
		this.#lastFrameDrawCallCount = this.#drawCallCount;
		this.#lastFrameDrawVertexCount = this.#drawVertexCount;
		this.#lastFrameCulledNodeCount = this.#culledNodeCount;
		this.#lastFrameCulledSubtreeCount = this.#culledSubtreeCount;
		this.#drawFrameNumber += 1;
		this.#lastFrameGeometryCacheHitCount = this.#geometryCacheHitCount;
		this.#lastFrameGeometryRebuildCount = this.#geometryRebuildCount;
		this.#lastFrameRetainedBatchCount = this.#retainedBatchCount;
		if (this.#frameProfiler !== null) {
			const lastFrameTriangleCount = this.getLastFrameTriangleCount();
			this.#frameProfiler.recordTwoDimensionalDrawCounts(this.#lastFrameDrawCallCount, lastFrameTriangleCount);
		}
		this.#drawCallCount = 0;
		this.#drawVertexCount = 0;
		this.#culledNodeCount = 0;
		this.#culledSubtreeCount = 0;
		this.#geometryCacheHitCount = 0;
		this.#geometryRebuildCount = 0;
		this.#retainedBatchCount = 0;
		this.#batchFlushIndex = 0;
		if (this.#dynamicAtlas !== null && this.#drawFrameNumber % DYNAMIC_ATLAS_SWEEP_FRAME_COUNT === 0) {
			this.#dynamicAtlas.sweep();
		}
	}

	//==============================================================================
	// 지난 프레임의 드로우 콜 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 지난 프레임의 드로우 콜 수.
	 */
	getLastFrameDrawCallCount() {
		return this.#lastFrameDrawCallCount;
	}

	//==============================================================================
	// 지난 프레임에 그린 정점 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 지난 프레임에 그린 정점 수.
	 */
	getLastFrameVertexCount() {
		return this.#lastFrameDrawVertexCount;
	}

	//==============================================================================
	// 지난 프레임에 그린 삼각형 수 반환. (모든 드로우 콜이 삼각형 목록이다)
	//==============================================================================
	/**
	 * @returns { number } 지난 프레임에 그린 삼각형 수.
	 */
	getLastFrameTriangleCount() {
		const lastFrameVertexCount = this.getLastFrameVertexCount();
		return System.Math.floor(lastFrameVertexCount / 3);
	}

	//==============================================================================
	// 화면 밖 거르기 설정. (기본 true)
	// - 켜면 WorldNode 가 컴포넌트를 그리기 전에, 켜진 컴포넌트가 모두 내용 영역 안에서만 그린다고 알리면(Component.isDrawnInsideContent)
	//   내용 영역이 화면 밖일 때 그 노드의 컴포넌트 그리기를 건너뛴다. 자식은 저마다 따로 보고 그대로 그린다.
	// - 판정은 그릴 때의 지금 변환(부모의 위치, 배율, 회전과 pushState 로 건 것 모두)으로 옮긴 영역의 경계 상자로 한다.
	// - 알리지 않는 컴포넌트(기본, 글자, 파티클, 직접 만든 컴포넌트)가 하나라도 켜져 있으면 그 노드는 거르지 않는다. draw 를 덮어쓴 노드도 거르지 않는다.
	// - 하위 트리 거르기(setSubtreeCullingEnabled, 기본 켜짐)를 켜 두면 노드의 하위 트리 그리기 경계(TransformNode.readSubtreeDrawBounds)가 화면 밖일 때
	//   그 노드와 자손의 그리기 순회를 통째로 건너뛴다. (갱신 tick 은 그대로 돈다)
	//==============================================================================
	/**
	 * @param { boolean } isCullingEnabled 화면 밖 거르기를 켤지. (true 일 때만 켠다)
	 */
	setCullingEnabled(isCullingEnabled) {
		this.#isCullingEnabled = isCullingEnabled === true;
	}

	//==============================================================================
	// 화면 밖 거르기 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 화면 밖 거르기가 켜졌으면 참.
	 */
	isCullingEnabled() {
		return this.#isCullingEnabled;
	}

	//==============================================================================
	// 화면 밖 하위 트리 거르기 설정. (기본 true, 화면 밖 거르기 setCullingEnabled 가 켜졌을 때만 거른다)
	// - 켜면 drawNode 가 노드에 변환을 건 뒤 그 노드의 하위 트리 그리기 경계(TransformNode.readSubtreeDrawBounds)를 지금 변환으로 옮겨,
	//   화면과 걸린 자르기(beginClipRect) 밖이면 그 노드와 자손의 그리기 순회를 통째로 건너뛴다. (스크롤 목록의 보이지 않는 줄을 돌지 않는다)
	// - 경계는 변환, 내용 크기, 자식, 켜짐, 보임, 컴포넌트가 바뀐 때만 다시 셈한다. 어디에 그리는지 모르는 것이 든 하위 트리는 건너뛰지 않는다.
	// - 갱신(tick)은 그대로 돈다. 기즈모를 모두 그리게 했으면(setForceGizmosVisible) 건너뛰지 않는다.
	//==============================================================================
	/**
	 * @param { boolean } isSubtreeCullingEnabled 화면 밖 하위 트리 거르기를 켤지. (true 일 때만 켠다)
	 * @example <caption>스크롤 목록에서 건너뛴 줄 수 보기</caption>
	 * import { Engine, EngineConfiguration, Scene } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		graphic.setSubtreeCullingEnabled(true);
	 * 		super.draw(graphic);
	 * 		console.log(graphic.isSubtreeCullingEnabled(), graphic.getLastFrameCulledSubtreeCount());
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setSubtreeCullingEnabled(isSubtreeCullingEnabled) {
		this.#isSubtreeCullingEnabled = isSubtreeCullingEnabled === true;
	}

	//==============================================================================
	// 화면 밖 하위 트리 거르기 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 켜졌으면 참. (화면 밖 거르기가 꺼져 있으면 켜져 있어도 거르지 않는다)
	 */
	isSubtreeCullingEnabled() {
		return this.#isSubtreeCullingEnabled;
	}

	//==============================================================================
	// 지난 프레임에 화면 밖이라 그리기를 통째로 건너뛴 하위 트리 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 지난 프레임에 건너뛴 하위 트리 수.
	 */
	getLastFrameCulledSubtreeCount() {
		return this.#lastFrameCulledSubtreeCount;
	}

	//==============================================================================
	// 노드의 하위 트리가 보이는 사각형과 놓인 꼴 반환. (drawNode 가 노드에 변환을 건 뒤 부른다)
	// - 하위 트리 경계를 지금 변환으로 옮긴 경계 상자가 화면과 걸린 자르기 밖이면 밖, 한 디바이스 픽셀 좁힌 보이는 사각형 안에 다 들면 안이다. (돌림, 기울임도 디바이스 좌표로 본다)
	//==============================================================================
	/**
	 * @param { TransformNode } node 그릴 노드.
	 * @param { boolean } isForceGizmosVisible 기즈모를 모두 그리는지.
	 * @returns { number } NODE_VISIBILITY_OUTSIDE 면 건너뛰고, NODE_VISIBILITY_INSIDE 면 자손은 견주지 않고 그린다. (모르거나 걸치면 NODE_VISIBILITY_UNKNOWN)
	 */
	#readNodeSubtreeVisibility(node, isForceGizmosVisible) {
		if (!this.#isCullingEnabled || !this.#isSubtreeCullingEnabled || isForceGizmosVisible || typeof node.readSubtreeDrawBounds !== "function") {
			return NODE_VISIBILITY_UNKNOWN;
		}
		const drawBounds = subtreeCullRect;
		if (!node.readSubtreeDrawBounds(drawBounds)) {
			return NODE_VISIBILITY_UNKNOWN;
		}
		if (!(drawBounds.size.x > 0 && drawBounds.size.y > 0)) {
			return NODE_VISIBILITY_OUTSIDE;
		}
		return this.#readLocalRectVisibility(drawBounds);
	}

	//==============================================================================
	// 노드를 부모 좌표에서 보아 보이는 사각형과 놓인 꼴 반환. (drawNode 가 노드에 변환을 걸기 전에 부른다, 지금 변환은 부모의 내용 좌표)
	// - 부모가 셈해 둔 노드의 경계(TransformNode.readParentDrawBounds)를 부모 좌표의 보이는 사각형과 견준다. 경계가 없으면 모른다(변환을 건 뒤 #readNodeSubtreeVisibility 가 본다).
	// - 부모 변환이 축에 맞으면 한 디바이스 픽셀 좁힌 보이는 사각형(부모 좌표)과도 견주어 그 안에 다 들면 안이다. (돌림이나 기울임이 있으면 변환을 건 뒤 본다)
	// - 보이는 사각형은 부모 하나에 한 번 셈한다. (변환과 자르기가 같으면 셈해 둔 것을 쓴다)
	//==============================================================================
	/**
	 * @param { TransformNode } node 그릴 노드.
	 * @returns { number } NODE_VISIBILITY_OUTSIDE 면 건너뛰고, NODE_VISIBILITY_INSIDE 면 자손은 견주지 않고 그린다. (모르거나 걸치면 NODE_VISIBILITY_UNKNOWN)
	 */
	#readNodeVisibilityInParent(node) {
		if (!this.#isCullingEnabled || !this.#isSubtreeCullingEnabled || this.#isForceGizmosVisible || typeof node.readParentDrawBounds !== "function") {
			return NODE_VISIBILITY_UNKNOWN;
		}
		const drawBounds = subtreeCullRect;
		if (!node.readParentDrawBounds(drawBounds)) {
			return NODE_VISIBILITY_UNKNOWN;
		}
		if (!(drawBounds.size.x > 0 && drawBounds.size.y > 0)) {
			return NODE_VISIBILITY_OUTSIDE;
		}
		if (!this.#updateLocalVisibleBounds()) {
			return NODE_VISIBILITY_UNKNOWN;
		}
		const leftX = drawBounds.position.x;
		const topY = drawBounds.position.y;
		const rightX = leftX + drawBounds.size.x;
		const bottomY = topY + drawBounds.size.y;
		if (leftX > this.#localVisibleMaximumX || topY > this.#localVisibleMaximumY || rightX < this.#localVisibleMinimumX || bottomY < this.#localVisibleMinimumY) {
			return NODE_VISIBILITY_OUTSIDE;
		}
		if (this.#isLocalInnerBoundsKnown && leftX >= this.#localInnerMinimumX && topY >= this.#localInnerMinimumY && rightX <= this.#localInnerMaximumX && bottomY <= this.#localInnerMaximumY) {
			return NODE_VISIBILITY_INSIDE;
		}
		return NODE_VISIBILITY_UNKNOWN;
	}

	//==============================================================================
	// 보이는 사각형 안에 다 든 조상 아래에서 노드를 건너뛸지 반환. (drawNode 가 부른다, 견주지 않고 그리는 것이 없는 노드만 건너뛴다)
	// - 부모가 셈해 둔 경계(변환을 걸기 전)나 하위 트리 경계(변환을 건 뒤)가 크기 0 이면 건너뛴다. (보이는 사각형 안을 하나씩 견주던 때와 건너뛴 수가 같다)
	//==============================================================================
	/**
	 * @param { TransformNode } node 그릴 노드.
	 * @param { boolean } isTransformed 노드에 변환을 걸었는지. (걸기 전이면 부모가 셈해 둔 경계, 건 뒤면 하위 트리 경계를 본다)
	 * @returns { number } 크기 0 이면 NODE_VISIBILITY_OUTSIDE, 크기가 있으면 NODE_VISIBILITY_INSIDE, 변환을 걸기 전에 모르면 NODE_VISIBILITY_UNKNOWN.
	 */
	#readInsideNodeVisibility(node, isTransformed) {
		const drawBounds = subtreeCullRect;
		if (!isTransformed) {
			if (typeof node.readParentDrawBounds !== "function" || !node.readParentDrawBounds(drawBounds)) {
				return NODE_VISIBILITY_UNKNOWN;
			}
		}
		else if (typeof node.readSubtreeDrawBounds !== "function" || !node.readSubtreeDrawBounds(drawBounds)) {
			return NODE_VISIBILITY_INSIDE;
		}
		return (drawBounds.size.x > 0 && drawBounds.size.y > 0) ? NODE_VISIBILITY_INSIDE : NODE_VISIBILITY_OUTSIDE;
	}

	//==============================================================================
	// 하위 트리가 보이는 사각형 안에 다 든 노드를 그리는 중인지 반환. (그리기 순회가 정한다)
	// - 하위 트리 거르기가 노드의 하위 트리 경계가 보이는 사각형(화면과 걸린 자르기를 한 디바이스 픽셀 좁힌 것) 안에 다 든다고 보면, 그 노드를 그리는 동안 참이다.
	//   그 아래 자손은 화면 밖 견주기(하위 트리 경계, 컴포넌트 거르기, 보이는 자식 범위)를 하지 않고 그린다. 그리는 것이 없는 자손(경계 크기 0)만 건너뛴다.
	// - 그 아래에서 자르기(beginClipRect, 마스크와 스크롤 칸)를 새로 걸면 그 자르기를 풀 때까지 거짓이다. (새 자르기 안에서 다시 견준다)
	// - 화면 밖 거르기나 하위 트리 거르기가 꺼졌거나 기즈모를 모두 그리면 거짓.
	//==============================================================================
	/**
	 * @returns { boolean } 지금 그리는 노드가 보이는 사각형 안에 다 들면 참.
	 * @example <caption>보이는 사각형 안에 다 든 노드의 컴포넌트가 견주기를 건너뛰기</caption>
	 * import { Engine, EngineConfiguration, Scene, WorldNode, Component, Paint, Rect, Vector2, Pivot, Colors } from "./build/vanilla.js";
	 *
	 * class InsideProbe extends Component {
	 * 	isDrawnInsideContent() {
	 * 		return true;
	 * 	}
	 * 	draw(graphic) {
	 * 		graphic.setFillColor(Colors.white);
	 * 		graphic.drawRect(Rect.create(0, 0, 10, 10));
	 * 		console.log(graphic.isInsideVisibleBounds());
	 * 	}
	 * }
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		super.initialize(engine);
	 * 		const node = new WorldNode();
	 * 		node.setPivot(Pivot.topLeft);
	 * 		node.setRect(100, 100, 40, 40);
	 * 		node.addComponent(Paint);
	 * 		node.addComponent(InsideProbe);
	 * 		this.getRoot().addChild(node);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	isInsideVisibleBounds() {
		return this.#insideVisibleClipStateSerial === this.#clipStateSerial && this.#insideVisibleViewportWidth === this.#appliedViewportWidth && this.#insideVisibleViewportHeight === this.#appliedViewportHeight
			&& this.#isCullingEnabled && this.#isSubtreeCullingEnabled && !this.#isForceGizmosVisible;
	}

	//==============================================================================
	// 보이는 사각형(화면과 걸린 자르기)을 지금 변환의 지역 좌표로 거꾸로 옮긴 경계 상자 읽기. (하위 트리 거르기가 켜졌을 때만, 알면 true)
	// - 돌림이나 기울임이 있으면 넉넉하다(네 꼭짓점의 경계 상자, 한 디바이스 픽셀씩 넓힘). 이 사각형 밖에 그리는 것은 보이지 않는다.
	// - 노드가 많은 자식 가운데 보이는 범위를 찾을 때 쓴다(TransformNode.drawChildren). 변환과 자르기가 같으면 다시 셈하지 않는다.
	// - 화면 밖 거르기나 하위 트리 거르기가 꺼졌거나, 기즈모를 모두 그리거나, 뷰포트를 아직 정하지 않았거나, 변환을 거꾸로 걸 수 없으면(배율 0) false.
	//==============================================================================
	/**
	 * @param { Rect } rect 경계 상자를 적을 곳. (지금 변환의 지역 좌표)
	 * @returns { boolean } 알면 참. (모르면 rect 를 건드리지 않는다)
	 * @example <caption>지금 변환에서 보이는 사각형 읽기</caption>
	 * import { Engine, EngineConfiguration, Scene, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const visibleRect = Rect.zero();
	 * 		graphic.pushState();
	 * 		graphic.translate(100, 0);
	 * 		console.log(graphic.readLocalVisibleBounds(visibleRect), visibleRect.position.x < -100);
	 * 		graphic.popState();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	readLocalVisibleBounds(rect) {
		if (!this.#isCullingEnabled || !this.#isSubtreeCullingEnabled || this.#isForceGizmosVisible || !this.#updateLocalVisibleBounds()) {
			return false;
		}
		rect.position.set(this.#localVisibleMinimumX, this.#localVisibleMinimumY);
		rect.size.set(this.#localVisibleMaximumX - this.#localVisibleMinimumX, this.#localVisibleMaximumY - this.#localVisibleMinimumY);
		return true;
	}

	//==============================================================================
	// 이번 프레임에 화면 밖이라 그리기를 통째로 건너뛴 하위 트리 수 더하기. (TransformNode.drawChildren 이 보이는 범위 밖 자식을 한꺼번에 건너뛰고 부른다)
	//==============================================================================
	/**
	 * @param { number } culledSubtreeCount 더할 하위 트리 수.
	 */
	addCulledSubtreeCount(culledSubtreeCount) {
		this.#culledSubtreeCount += culledSubtreeCount;
	}

	//==============================================================================
	// 보이는 사각형(화면과 걸린 자르기, isLocalRectVisible 과 같은 것)을 지금 변환의 지역 좌표로 거꾸로 옮긴 경계 상자 셈하기. (셈할 수 있으면 true)
	// - 돌림이나 기울임이 있으면 네 꼭짓점을 옮긴 경계 상자라 넉넉하다. 셈의 오차를 덮으려고 디바이스 사각형을 한 픽셀씩 넓혀 옮긴다.
	// - 변환과 보이는 디바이스 사각형이 지난번과 같으면 다시 셈하지 않는다. (한 부모의 자식들을 그리는 동안은 같다)
	// - 뷰포트를 아직 정하지 않았거나 변환을 거꾸로 걸 수 없으면(배율 0) false.
	//==============================================================================
	/**
	 * @returns { boolean } 셈할 수 있으면 참.
	 */
	#updateLocalVisibleBounds() {
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		if (viewportWidth <= 0 || viewportHeight <= 0) {
			return false;
		}
		let visibleMinimumX = 0;
		let visibleMinimumY = 0;
		let visibleMaximumX = viewportWidth;
		let visibleMaximumY = viewportHeight;
		const clipStack = this.#clipStack;
		if (clipStack.length > 0) {
			const clipEntry = clipStack[clipStack.length - 1];
			visibleMinimumX = System.Math.max(visibleMinimumX, clipEntry.cullMinimumX);
			visibleMinimumY = System.Math.max(visibleMinimumY, clipEntry.cullMinimumY);
			visibleMaximumX = System.Math.min(visibleMaximumX, clipEntry.cullMaximumX);
			visibleMaximumY = System.Math.min(visibleMaximumY, clipEntry.cullMaximumY);
		}
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const keyList = this.#localVisibleKeyList;
		if (keyList[0] === matrixA && keyList[1] === matrixB && keyList[2] === matrixC && keyList[3] === matrixD && keyList[4] === matrixE && keyList[5] === matrixF
			&& keyList[6] === visibleMinimumX && keyList[7] === visibleMinimumY && keyList[8] === visibleMaximumX && keyList[9] === visibleMaximumY) {
			return this.#isLocalVisibleBoundsKnown;
		}
		keyList[0] = matrixA;
		keyList[1] = matrixB;
		keyList[2] = matrixC;
		keyList[3] = matrixD;
		keyList[4] = matrixE;
		keyList[5] = matrixF;
		keyList[6] = visibleMinimumX;
		keyList[7] = visibleMinimumY;
		keyList[8] = visibleMaximumX;
		keyList[9] = visibleMaximumY;

		// 거꾸로 건다. (지역 = 역행렬 x (디바이스 - 옮김))
		const determinant = matrixA * matrixD - matrixB * matrixC;
		this.#isLocalInnerBoundsKnown = false;
		if (determinant === 0 || !System.Number.isFinite(determinant)) {
			this.#isLocalVisibleBoundsKnown = false;
			return false;
		}
		const inverseDeterminant = 1 / determinant;
		const leftX = visibleMinimumX - 1 - matrixE;
		const topY = visibleMinimumY - 1 - matrixF;
		const rightX = visibleMaximumX + 1 - matrixE;
		const bottomY = visibleMaximumY + 1 - matrixF;
		const leftTopX = (matrixD * leftX - matrixC * topY) * inverseDeterminant;
		const leftTopY = (matrixA * topY - matrixB * leftX) * inverseDeterminant;
		const rightTopX = (matrixD * rightX - matrixC * topY) * inverseDeterminant;
		const rightTopY = (matrixA * topY - matrixB * rightX) * inverseDeterminant;
		const leftBottomX = (matrixD * leftX - matrixC * bottomY) * inverseDeterminant;
		const leftBottomY = (matrixA * bottomY - matrixB * leftX) * inverseDeterminant;
		const rightBottomX = (matrixD * rightX - matrixC * bottomY) * inverseDeterminant;
		const rightBottomY = (matrixA * bottomY - matrixB * rightX) * inverseDeterminant;
		const minimumX = System.Math.min(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const minimumY = System.Math.min(leftTopY, rightTopY, leftBottomY, rightBottomY);
		const maximumX = System.Math.max(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const maximumY = System.Math.max(leftTopY, rightTopY, leftBottomY, rightBottomY);
		const isFinite = System.Number.isFinite(minimumX) && System.Number.isFinite(minimumY) && System.Number.isFinite(maximumX) && System.Number.isFinite(maximumY);
		this.#localVisibleMinimumX = minimumX;
		this.#localVisibleMinimumY = minimumY;
		this.#localVisibleMaximumX = maximumX;
		this.#localVisibleMaximumY = maximumY;
		this.#isLocalVisibleBoundsKnown = isFinite;

		// 축에 맞으면(돌림, 기울임 없음) 한 디바이스 픽셀 좁힌 보이는 사각형도 옮겨 둔다. (이 안에 다 든 것은 보이는 사각형 안에 다 든다)
		if (isFinite && matrixB === 0 && matrixC === 0 && visibleMaximumX - visibleMinimumX > 2 && visibleMaximumY - visibleMinimumY > 2) {
			const innerLeftX = (visibleMinimumX + 1 - matrixE) / matrixA;
			const innerRightX = (visibleMaximumX - 1 - matrixE) / matrixA;
			const innerTopY = (visibleMinimumY + 1 - matrixF) / matrixD;
			const innerBottomY = (visibleMaximumY - 1 - matrixF) / matrixD;
			this.#localInnerMinimumX = System.Math.min(innerLeftX, innerRightX);
			this.#localInnerMinimumY = System.Math.min(innerTopY, innerBottomY);
			this.#localInnerMaximumX = System.Math.max(innerLeftX, innerRightX);
			this.#localInnerMaximumY = System.Math.max(innerTopY, innerBottomY);
			this.#isLocalInnerBoundsKnown = System.Number.isFinite(this.#localInnerMinimumX) && System.Number.isFinite(this.#localInnerMinimumY) && System.Number.isFinite(this.#localInnerMaximumX) && System.Number.isFinite(this.#localInnerMaximumY);
		}
		return isFinite;
	}

	//==============================================================================
	// 지금 변환으로 옮긴 사각형이 화면(드로잉 버퍼)과 걸린 자르기 안에 걸치는지 반환. (네 꼭짓점을 옮긴 경계 상자로 본다)
	// - 투영과 같은 디바이스 픽셀 좌표로 보므로 클립 공간 밖인지와 같다. (뷰포트를 줄여 그려도 맞다)
	// - beginClipRect 로 건 자르기(겹친 것 모두)의 경계 상자 밖이면 보이지 않는 것으로 본다. (유니티 RectMask2D 처럼 스크롤 칸 밖 줄을 그리지 않는다)
	// - 뷰포트를 아직 정하지 않았으면(applySettings 전) 걸치는 것으로 본다.
	//==============================================================================
	/**
	 * @param { Rect } rect 지금 변환으로 옮기기 전의 사각형. (로컬 좌표)
	 * @returns { boolean } 화면에 걸치면 참.
	 */
	isLocalRectVisible(rect) {
		return this.#readLocalRectVisibility(rect) !== NODE_VISIBILITY_OUTSIDE;
	}

	//==============================================================================
	// 지금 변환으로 옮긴 사각형이 보이는 사각형(화면과 걸린 자르기)과 놓인 꼴 반환. (isLocalRectVisible 과 하위 트리 거르기가 쓴다)
	// - 네 꼭짓점을 옮긴 경계 상자가 보이는 사각형에 걸치지 않으면 밖, 한 디바이스 픽셀 좁힌 보이는 사각형 안에 다 들면 안이다.
	// - 뷰포트를 아직 정하지 않았으면 모른다. (걸치는 것으로 본다)
	//==============================================================================
	/**
	 * @param { Rect } rect 지금 변환으로 옮기기 전의 사각형. (로컬 좌표)
	 * @returns { number } NODE_VISIBILITY_OUTSIDE, NODE_VISIBILITY_INSIDE, 걸치거나 모르면 NODE_VISIBILITY_UNKNOWN.
	 */
	#readLocalRectVisibility(rect) {
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		if (viewportWidth <= 0 || viewportHeight <= 0) {
			return NODE_VISIBILITY_UNKNOWN;
		}
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;

		// 네 꼭짓점. (왼쪽 위, 오른쪽 위, 왼쪽 아래, 오른쪽 아래)
		const leftTopX = matrixA * leftX + matrixC * topY + matrixE;
		const leftTopY = matrixB * leftX + matrixD * topY + matrixF;
		const rightTopX = matrixA * rightX + matrixC * topY + matrixE;
		const rightTopY = matrixB * rightX + matrixD * topY + matrixF;
		const leftBottomX = matrixA * leftX + matrixC * bottomY + matrixE;
		const leftBottomY = matrixB * leftX + matrixD * bottomY + matrixF;
		const rightBottomX = matrixA * rightX + matrixC * bottomY + matrixE;
		const rightBottomY = matrixB * rightX + matrixD * bottomY + matrixF;
		const minimumX = System.Math.min(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const maximumX = System.Math.max(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const minimumY = System.Math.min(leftTopY, rightTopY, leftBottomY, rightBottomY);
		const maximumY = System.Math.max(leftTopY, rightTopY, leftBottomY, rightBottomY);

		// 걸린 자르기의 경계 상자도 본다. (자르기 밖은 보이지 않는다, 유니티 RectMask2D 와 같다)
		let visibleMinimumX = 0;
		let visibleMinimumY = 0;
		let visibleMaximumX = viewportWidth;
		let visibleMaximumY = viewportHeight;
		const clipStack = this.#clipStack;
		if (clipStack.length > 0) {
			const clipEntry = clipStack[clipStack.length - 1];
			visibleMinimumX = System.Math.max(visibleMinimumX, clipEntry.cullMinimumX);
			visibleMinimumY = System.Math.max(visibleMinimumY, clipEntry.cullMinimumY);
			visibleMaximumX = System.Math.min(visibleMaximumX, clipEntry.cullMaximumX);
			visibleMaximumY = System.Math.min(visibleMaximumY, clipEntry.cullMaximumY);
		}
		// 걸치는지는 옛 꼴 그대로 본다. (값이 수가 아니면 밖)
		if (!(maximumX >= visibleMinimumX && maximumY >= visibleMinimumY && minimumX <= visibleMaximumX && minimumY <= visibleMaximumY)) {
			return NODE_VISIBILITY_OUTSIDE;
		}
		if (minimumX >= visibleMinimumX + 1 && minimumY >= visibleMinimumY + 1 && maximumX <= visibleMaximumX - 1 && maximumY <= visibleMaximumY - 1) {
			return NODE_VISIBILITY_INSIDE;
		}
		return NODE_VISIBILITY_UNKNOWN;
	}

	//==============================================================================
	// 이번 프레임에 화면 밖이라 컴포넌트를 건너뛴 노드 수 더하기. (WorldNode 가 부른다)
	//==============================================================================
	/**
	 * @param { number } culledNodeCount 더할 노드 수.
	 */
	addCulledNodeCount(culledNodeCount) {
		this.#culledNodeCount += culledNodeCount;
	}

	//==============================================================================
	// 지난 프레임에 화면 밖이라 컴포넌트를 건너뛴 노드 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 지난 프레임에 건너뛴 노드 수.
	 */
	getLastFrameCulledNodeCount() {
		return this.#lastFrameCulledNodeCount;
	}

	//==============================================================================
	// 묶어 그리기 켜고 끄기. (엔진이 처음에 켠다, 끄면 그리기 하나에 드로우 콜 하나)
	// - 켜면 연이은 드로우(이미지, 도형, 글자, 정점 색 쿼드)를 정점에 변환과 색을 실어 쌓아 두었다가 한 번의 드로우 콜로 그린다.
	// - 텍스처는 한 묶음에 여러 장(기기 텍스처 유닛 수와 16 가운데 작은 것)까지 묶어 텍스처가 바뀌어도 이어진다. (PixiJS 와 같은 꼴)
	// - 축에 맞고 화소 경계에 놓인 자르기(beginClipRect)는 정점의 자르기 사각형으로 셰이더가 잘라 묶음을 끊지 않는다. (돌아갔거나 둥근 자르기는 스텐실)
	// - 텍스처 칸이 차거나, 블렌드, 스텐실 자르기, 바꿔 끼운 셰이더가 바뀌거나 버퍼가 차면 그때까지 쌓인 것을 그리고, 프레임 끝에 엔진이 남은 것을 그린다.
	// - 엔진 루프 밖에서 그려도(엔진 없이 만든 Graphic, 제 requestAnimationFrame, 입력 처리기) 그 작업이 끝날 때(마이크로태스크) 남은 것을 그린다. 브라우저가 캔버스를 화면에 내기 전이라, 2D 캔버스처럼 따로 내보내지 않아도 보인다.
	// - 켠 채로 WebGL 을 직접 다루는 패스(외부 렌더러 등)를 끼울 때는 그 전에 flushBatch() 를 부른다.
	//==============================================================================
	/**
	 * @param { boolean } isBatchingEnabled 묶어 그리기를 켤지. (true 일 때만 켠다, 끄면 쌓인 것을 먼저 그린다)
	 */
	setBatchingEnabled(isBatchingEnabled) {
		if (!isBatchingEnabled) {
			this.flushBatch();
		}
		else {
			this.ensureSpriteBatchResources();
		}
		this.#isBatchingEnabled = isBatchingEnabled === true;
	}

	//==============================================================================
	// 묶어 그리기를 켰는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 묶어 그리기가 켜졌으면 참.
	 */
	isBatchingEnabled() {
		return this.#isBatchingEnabled;
	}

	//==============================================================================
	// 묶어 그리기 자원 준비. (셰이더 / 버텍스 어레이)
	//==============================================================================
	/**
	 * @private
	 */
	ensureSpriteBatchResources() {
		if (this.#batchShaderProgram) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const maximumTextureUnitCount = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_IMAGE_UNITS);
		const textureSlotCount = System.Math.max(1, System.Math.min(maximumTextureUnitCount, BATCH_TEXTURE_SLOT_LIMIT));
		this.#batchTextureSlotCount = textureSlotCount;
		this.#batchTextureList = new Array(textureSlotCount).fill(null);
		this.#batchTextureCount = 0;
		this.#batchClipRectData = new Float32Array(BATCH_CLIP_SLOT_CAPACITY * 4);
		this.#batchClipRectData[0] = -BATCH_UNCLIPPED_EXTENT;
		this.#batchClipRectData[1] = -BATCH_UNCLIPPED_EXTENT;
		this.#batchClipRectData[2] = BATCH_UNCLIPPED_EXTENT;
		this.#batchClipRectData[3] = BATCH_UNCLIPPED_EXTENT;
		this.#batchClipRectCount = 1;
		this.#uploadedBatchFramebufferHeight = -1;
		this.#uploadedBatchClipRectData = new Float32Array(BATCH_CLIP_SLOT_CAPACITY * 4);
		this.#uploadedBatchClipRectCount = 0;
		this.#batchShaderProgram = new ShaderProgram(webGL2RenderingContext, BATCH_VERTEXSHADER_SOURCE, createBatchFragmentShaderSource(textureSlotCount));
		// 묶음 배열은 작게 지어 모자랄 때 두 배씩 늘린다. (ensureBatchVertexCapacity)
		// 묶음 버퍼는 저장소를 미리 잡지 않는다. 그릴 때마다 bufferData 로 쓴 만큼 새 저장소를 잡는다. (flushBatch)
		this.#batchVertexData = new Float32Array(BATCH_INITIAL_VERTEX_CAPACITY * BATCH_FLOATS_PER_VERTEX);
		this.#batchVertexArray = webGL2RenderingContext.createVertexArray();
		this.#batchVertexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindVertexArray(this.#batchVertexArray);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#batchVertexBuffer);
		this.setupBatchVertexAttributes();
		webGL2RenderingContext.bindVertexArray(null);
		this.useShaderProgram(this.#batchShaderProgram);
		const textureUnitList = new Int32Array(textureSlotCount);
		for (let slotIndex = 0; slotIndex < textureSlotCount; ++slotIndex) {
			textureUnitList[slotIndex] = slotIndex;
		}
		const mainTextureListLocation = this.#batchShaderProgram.getUniformLocation("mainTextureList");
		webGL2RenderingContext.uniform1iv(mainTextureListLocation, textureUnitList);
		this.applyImageMipmapBias(this.#batchShaderProgram);
		const activeShaderProgram = this.getShaderProgram();
		this.useShaderProgram(activeShaderProgram);
		webGL2RenderingContext.bindVertexArray(this.getVertexArray());
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
	}

	//==============================================================================
	// 묶음 셰이더의 정점 속성을 지금 묶인 버텍스 어레이와 버퍼에 걸기. (묶음 버퍼와 남김 칸 버퍼가 같은 꼴을 쓴다)
	//==============================================================================
	/**
	 * @private
	 */
	setupBatchVertexAttributes() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const batchShaderProgram = this.#batchShaderProgram;
		const positionLocation = batchShaderProgram.getAttributeLocation("vertexPosition");
		const textureCoordinateLocation = batchShaderProgram.getAttributeLocation("vertexTextureCoordinate");
		const colorLocation = batchShaderProgram.getAttributeLocation("vertexColor");
		const tintColorLocation = batchShaderProgram.getAttributeLocation("vertexTintColor");
		const slotLocation = batchShaderProgram.getAttributeLocation("vertexSlot");
		const strideBytes = BATCH_FLOATS_PER_VERTEX * 4;
		webGL2RenderingContext.enableVertexAttribArray(positionLocation);
		webGL2RenderingContext.vertexAttribPointer(positionLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 0);
		webGL2RenderingContext.enableVertexAttribArray(textureCoordinateLocation);
		webGL2RenderingContext.vertexAttribPointer(textureCoordinateLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 8);
		webGL2RenderingContext.enableVertexAttribArray(colorLocation);
		webGL2RenderingContext.vertexAttribPointer(colorLocation, 4, webGL2RenderingContext.FLOAT, false, strideBytes, 16);
		webGL2RenderingContext.enableVertexAttribArray(tintColorLocation);
		webGL2RenderingContext.vertexAttribPointer(tintColorLocation, 4, webGL2RenderingContext.FLOAT, false, strideBytes, 32);
		webGL2RenderingContext.enableVertexAttribArray(slotLocation);
		webGL2RenderingContext.vertexAttribPointer(slotLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 48);
	}

	//==============================================================================
	// 빈 묶음에 조각을 적기 시작. (이번 프레임 그리기 차례의 남김 칸을 고른다)
	// - 묶음에 넣는 정점을 차례대로 조각으로 적는다. 캐시 조각은 조각과 그 판을, 캐시 없이 바로 쓴 정점은 '바로 쓴 구간'으로 정점 수만 적는다.
	// - 그릴 때 지난 프레임 같은 차례의 조각과 같은 자리의 같은 캐시 조각(같은 판)은 GPU 버퍼에 이미 있으므로 올리지 않고, 바뀐 범위만 bufferSubData 로 고쳐 올린다.
	//   바로 쓴 구간은 늘 바뀐 것으로 친다. 앞 조각의 정점 수가 달라 자리가 밀리면 그 뒤는 모두 바뀐 것이다. 바뀐 것이 없으면 남긴 버퍼를 그대로 그린다.
	//   (유니티 UGUI Canvas 가 바뀐 것이 없으면 지난 묶음 메시를 다시 짓지 않고 그대로 그리는 꼴, 바뀐 그래픽만 다시 짓는 것과 같은 사상)
	// - 캐시 조각은 지난 프레임 같은 차례를 남겼을 때만 정점을 묶음 배열에 옮기지 않고 미뤄 둔다. 올릴 때 바뀐 조각만 옮긴다.
	//==============================================================================
	/**
	 * @private
	 */
	beginBatchSegments() {
		const flushIndex = this.#batchFlushIndex;
		if (flushIndex >= BATCH_RETAINED_FLUSH_CAPACITY) {
			this.#batchRetainedFlush = null;
			return;
		}
		const retainedFlushList = this.#batchRetainedFlushList;
		while (retainedFlushList.length <= flushIndex) {
			// 지금 적는 조각 목록(segmentList, versionList, countList, deferredList)과 GPU 버퍼에 든 지난 조각 목록(previous...)을 그릴 때마다 맞바꾼다.
			// segmentList 의 null 은 바로 쓴 구간이다. bufferVertexCount 는 GPU 버퍼 저장소의 정점 수.
			// directVertexData 는 바로 쓴 구간의 정점을 이어 붙여 떠 둔 것, directOffsetList 는 조각마다 그 안의 시작 자리다. (다음 프레임에 같은지 견준다, 이것도 맞바꾼다)
			retainedFlushList.push({ vertexArray: null, vertexBuffer: null, segmentList: [], versionList: [], countList: [], deferredList: [], directOffsetList: [], directVertexData: null, previousSegmentList: [], previousVersionList: [], previousCountList: [], previousDirectOffsetList: [], previousDirectVertexData: null, previousSegmentCount: 0, bufferVertexCount: 0, isValid: false });
		}
		const retainedFlush = retainedFlushList[flushIndex];
		this.#batchRetainedFlush = retainedFlush;
		this.#batchSegmentCount = 0;
		this.#batchDeferredSegmentCount = 0;
		// 지난 프레임 같은 차례를 남기지 못했으면(GPU 버퍼에 쓸 것이 없다) 미루지 않고 옮기며 조각만 적는다.
		this.#isBatchSegmentDeferring = retainedFlush.isValid;
	}

	//==============================================================================
	// 지금 묶음에 캐시 조각 하나 적기. (그릴 때 지난 프레임 같은 차례 같은 자리의 조각과 판까지 견준다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } subAppend 묶음에 넣은 조각.
	 * @param { boolean } isDeferred 정점을 묶음 배열에 옮기지 않고 미뤘는지. (캐시를 적으며 이미 쓴 조각은 거짓)
	 */
	addBatchSegment(subAppend, isDeferred) {
		const retainedFlush = this.#batchRetainedFlush;
		const segmentIndex = this.#batchSegmentCount;
		retainedFlush.segmentList[segmentIndex] = subAppend;
		retainedFlush.versionList[segmentIndex] = subAppend.version;
		retainedFlush.countList[segmentIndex] = subAppend.vertexCount;
		retainedFlush.deferredList[segmentIndex] = isDeferred;
		if (isDeferred) {
			this.#batchDeferredSegmentCount += 1;
		}
		subAppend.segmentBatchGeneration = this.#batchGeneration;
		this.#batchSegmentCount = segmentIndex + 1;
	}

	//==============================================================================
	// 지금 묶음에 캐시 없이 바로 쓴 정점 적기. (바로 앞 조각도 바로 쓴 구간이면 그 구간을 늘린다, 그릴 때 늘 바뀐 것으로 친다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount 묶음 배열에 바로 쓴 정점 수.
	 */
	addBatchDirectSpan(vertexCount) {
		const retainedFlush = this.#batchRetainedFlush;
		const segmentIndex = this.#batchSegmentCount;
		if (segmentIndex > 0 && retainedFlush.segmentList[segmentIndex - 1] === null) {
			retainedFlush.countList[segmentIndex - 1] += vertexCount;
			return;
		}
		retainedFlush.segmentList[segmentIndex] = null;
		retainedFlush.versionList[segmentIndex] = -1;
		retainedFlush.countList[segmentIndex] = vertexCount;
		retainedFlush.deferredList[segmentIndex] = false;
		this.#batchSegmentCount = segmentIndex + 1;
	}

	//==============================================================================
	// 미뤄 둔 캐시 조각의 디바이스 정점을 묶음 배열의 제자리에 옮겨 쓰기. (캐시를 적으며 이미 쓴 조각은 건너뛴다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 조각을 적은 남김 칸.
	 */
	writeBatchSegments(retainedFlush) {
		if (this.#batchDeferredSegmentCount === 0) {
			return;
		}
		const segmentList = retainedFlush.segmentList;
		const deferredList = retainedFlush.deferredList;
		const batchVertexData = this.#batchVertexData;
		let targetOffset = 0;
		const countList = retainedFlush.countList;
		for (let segmentIndex = 0; segmentIndex < this.#batchSegmentCount; ++segmentIndex) {
			const floatCount = countList[segmentIndex] * BATCH_FLOATS_PER_VERTEX;
			if (!deferredList[segmentIndex]) {
				targetOffset += floatCount;
				continue;
			}
			const subAppend = segmentList[segmentIndex];
			const worldVertexData = subAppend.worldVertexData;
			// 정점이 많으면 한 번에 옮기고(memcpy), 적으면 부르는 값이 더 커 하나씩 옮긴다.
			if (subAppend.vertexCount > GEOMETRY_COPY_LOOP_VERTEX_COUNT) {
				batchVertexData.set(worldVertexData, targetOffset);
			}
			else {
				for (let floatIndex = 0; floatIndex < floatCount; ++floatIndex) {
					batchVertexData[targetOffset + floatIndex] = worldVertexData[floatIndex];
				}
			}
			targetOffset += floatCount;
		}
		this.#batchDeferredSegmentCount = 0;
	}

	//==============================================================================
	// 미뤄 둔 조각의 정점을 덮어써야 하면(한 묶음에 같은 캐시 조각을 다시 넣음), 미뤄 둔 조각을 옮겨 쓰고 이 묶음은 남기지 않는다.
	//==============================================================================
	/**
	 * @private
	 */
	endBatchSegments() {
		const retainedFlush = this.#batchRetainedFlush;
		this.writeBatchSegments(retainedFlush);
		retainedFlush.isValid = false;
		this.#batchRetainedFlush = null;
		this.#batchSegmentCount = 0;
	}

	//==============================================================================
	// 묶음에 정점을 쌓을 자리 마련. (텍스처 칸 번호를 돌려준다)
	// - 텍스처가 묶음에 없으면 빈 칸에 넣는다. 칸이 다 찼거나, 셰이더 자르기의 새 표 칸이 없거나, 정점 자리가 모자라면 그때까지 쌓인 것을 먼저 그린다.
	// - 셰이더 자르기의 표 칸 번호는 #shaderClipSlot 에 맞춰 둔다. (자르기가 걸리지 않았으면 0)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount 쌓을 정점 수.
	 * @param { WebGLTexture } texture 쌓을 정점이 쓰는 텍스처.
	 * @returns { number } 텍스처 칸 번호.
	 */
	prepareSpriteBatch(vertexCount, texture) {
		this.ensureSpriteBatchResources();
		// 엔진 루프 밖에서 그린 것도 이 작업이 끝날 때 그린다. (엔진 프레임 안이면 프레임 끝에 엔진이 먼저 그려 빈 묶음이다)
		if (!this.#isBatchFlushScheduled) {
			this.#isBatchFlushScheduled = true;
			System.queueMicrotask(this.#scheduledBatchFlush);
		}
		let textureSlot = this.findSpriteBatchTextureSlot(texture);
		const isTextureSlotMissing = textureSlot < 0 && this.#batchTextureCount >= this.#batchTextureSlotCount;
		const isClipSlotMissing = this.#isShaderClipActive && this.#shaderClipSlotGeneration !== this.#batchGeneration && this.#batchClipRectCount >= BATCH_CLIP_SLOT_CAPACITY;
		const isVertexCapacityMissing = this.#batchVertexCount + vertexCount > BATCH_VERTEX_CAPACITY;
		if (isTextureSlotMissing || isClipSlotMissing || isVertexCapacityMissing) {
			this.flushBatch();
			textureSlot = -1;
		}
		this.ensureBatchVertexCapacity(this.#batchVertexCount + vertexCount);
		if (textureSlot < 0) {
			textureSlot = this.#batchTextureCount;
			this.#batchTextureList[textureSlot] = texture;
			this.#batchTextureCount += 1;
		}
		if (!this.#isShaderClipActive) {
			this.#shaderClipSlot = 0;
		}
		else if (this.#shaderClipSlotGeneration !== this.#batchGeneration) {
			const clipSlot = this.#batchClipRectCount;
			const clipRectData = this.#batchClipRectData;
			const shaderClipRect = this.#shaderClipRect;
			clipRectData[clipSlot * 4] = shaderClipRect[0];
			clipRectData[clipSlot * 4 + 1] = shaderClipRect[1];
			clipRectData[clipSlot * 4 + 2] = shaderClipRect[2];
			clipRectData[clipSlot * 4 + 3] = shaderClipRect[3];
			this.#batchClipRectCount += 1;
			this.#shaderClipSlot = clipSlot;
			this.#shaderClipSlotGeneration = this.#batchGeneration;

			// 맨 위 자르기 칸에도 적어, 안쪽 자르기를 마치고 돌아올 때 같은 묶음이면 표 칸을 다시 쓴다.
			const clipStack = this.#clipStack;
			const topEntry = clipStack[clipStack.length - 1];
			topEntry.shaderClipSlot = clipSlot;
			topEntry.shaderClipSlotGeneration = this.#batchGeneration;
		}
		return textureSlot;
	}

	//==============================================================================
	// 남긴 묶음에서 지난번과 달라 고쳐 올릴 정점 범위 모으기. (#batchDirtyRangeList 에 [시작, 끝] 을 차례로 적고 범위 수를 돌려준다)
	// - 같은 자리에 같은 캐시 조각(같은 판, 같은 정점 수)이 있으면 GPU 버퍼에 이미 있다. 바뀐 조각은 바뀐 것이다.
	//   바로 쓴 구간은 판이 없으므로 지난 프레임 같은 자리의 바로 쓴 구간과 정점 값을 견준다. (바깥선처럼 캐시 없이 그리는 것이 그대로면 올리지 않는다)
	//   앞 조각의 정점 수가 달라져 자리가 밀린 뒤로는 모두 바뀐 것이다. (미룬 조각의 정점은 옮기지 않는다, writeBatchSegmentsInRanges)
	// - 바로 쓴 구간의 정점은 다음 프레임에 견주게 떠 둔다. (recordBatchDirectSpan)
	// - 사이가 BATCH_RETAINED_MERGE_GAP_VERTEX_COUNT 이하인 범위는 합치고, 범위가 BATCH_RETAINED_RANGE_LIMIT 개를 넘으면 첫 범위부터 끝 범위까지 하나로 합친다.
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 조각을 적은 남김 칸. (지난 조각 목록이 GPU 버퍼에 든 것과 같아야 한다)
	 * @returns { number } 고쳐 올릴 범위 수. (0 이면 바뀐 것이 없다)
	 */
	collectBatchDirtyRanges(retainedFlush) {
		const segmentList = retainedFlush.segmentList;
		const versionList = retainedFlush.versionList;
		const countList = retainedFlush.countList;
		const previousSegmentList = retainedFlush.previousSegmentList;
		const previousVersionList = retainedFlush.previousVersionList;
		const previousCountList = retainedFlush.previousCountList;
		const previousDirectOffsetList = retainedFlush.previousDirectOffsetList;
		const previousDirectVertexData = retainedFlush.previousDirectVertexData;
		const previousSegmentCount = retainedFlush.previousSegmentCount;
		const segmentCount = this.#batchSegmentCount;
		const batchVertexData = this.#batchVertexData;
		const dirtyRangeList = this.#batchDirtyRangeList;
		let rangeCount = 0;
		let directFloatCount = 0;
		let isLayoutSame = true;
		let startVertex = 0;
		for (let segmentIndex = 0; segmentIndex < segmentCount; ++segmentIndex) {
			const subAppend = segmentList[segmentIndex];
			const vertexCount = countList[segmentIndex];
			if (isLayoutSame && (segmentIndex >= previousSegmentCount || previousCountList[segmentIndex] !== vertexCount)) {
				isLayoutSame = false;
			}
			let isDirty = !isLayoutSame || previousSegmentList[segmentIndex] !== subAppend || previousVersionList[segmentIndex] !== versionList[segmentIndex];
			if (subAppend === null) {
				// 지난 프레임 같은 자리도 같은 길이의 바로 쓴 구간이면 정점 값을 견준다.
				const floatStart = startVertex * BATCH_FLOATS_PER_VERTEX;
				const floatCount = vertexCount * BATCH_FLOATS_PER_VERTEX;
				if (!isDirty) {
					const previousOffset = previousDirectOffsetList[segmentIndex];
					for (let floatIndex = 0; floatIndex < floatCount; ++floatIndex) {
						if (batchVertexData[floatStart + floatIndex] !== previousDirectVertexData[previousOffset + floatIndex]) {
							isDirty = true;
							break;
						}
					}
				}
				directFloatCount = this.recordBatchDirectSpan(retainedFlush, segmentIndex, floatStart, floatCount, directFloatCount);
			}
			const endVertex = startVertex + vertexCount;
			if (isDirty) {
				if (rangeCount > 0 && startVertex - dirtyRangeList[rangeCount * 2 - 1] <= BATCH_RETAINED_MERGE_GAP_VERTEX_COUNT) {
					dirtyRangeList[rangeCount * 2 - 1] = endVertex;
				}
				else {
					dirtyRangeList[rangeCount * 2] = startVertex;
					dirtyRangeList[rangeCount * 2 + 1] = endVertex;
					rangeCount += 1;
				}
			}
			startVertex = endVertex;
		}
		if (rangeCount > BATCH_RETAINED_RANGE_LIMIT) {
			dirtyRangeList[1] = dirtyRangeList[rangeCount * 2 - 1];
			rangeCount = 1;
		}
		return rangeCount;
	}

	//==============================================================================
	// 바로 쓴 구간 하나의 정점을 남김 칸에 떠 두기. (다음 프레임에 같은 자리의 구간과 견준다, 모자라면 두 배씩 늘린다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 조각을 적은 남김 칸.
	 * @param { number } segmentIndex 조각 번호.
	 * @param { number } floatStart 묶음 배열에서 구간이 시작하는 자리. (float 수)
	 * @param { number } floatCount 구간의 float 수.
	 * @param { number } directFloatCount 이번 묶음에서 이미 떠 둔 float 수.
	 * @returns { number } 이 구간까지 떠 둔 float 수.
	 */
	recordBatchDirectSpan(retainedFlush, segmentIndex, floatStart, floatCount, directFloatCount) {
		let directVertexData = retainedFlush.directVertexData;
		const requiredFloatCount = directFloatCount + floatCount;
		if (directVertexData === null || directVertexData.length < requiredFloatCount) {
			let floatCapacity = directVertexData === null ? 6 * 64 * BATCH_FLOATS_PER_VERTEX : directVertexData.length; // 처음에는 사각형 64 개.
			while (floatCapacity < requiredFloatCount) {
				floatCapacity *= 2;
			}
			const grownVertexData = new Float32Array(floatCapacity);
			if (directVertexData !== null) {
				grownVertexData.set(directVertexData.subarray(0, directFloatCount));
			}
			directVertexData = grownVertexData;
			retainedFlush.directVertexData = directVertexData;
		}
		directVertexData.set(this.#batchVertexData.subarray(floatStart, floatStart + floatCount), directFloatCount);
		retainedFlush.directOffsetList[segmentIndex] = directFloatCount;
		return requiredFloatCount;
	}

	//==============================================================================
	// 묶음의 바로 쓴 구간을 모두 떠 두기. (지난 조각과 견주지 않고 모두 올리는 때, 다음 프레임에 견줄 것을 남긴다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 조각을 적은 남김 칸.
	 */
	recordBatchDirectSpans(retainedFlush) {
		const segmentList = retainedFlush.segmentList;
		const countList = retainedFlush.countList;
		let startVertex = 0;
		let directFloatCount = 0;
		for (let segmentIndex = 0; segmentIndex < this.#batchSegmentCount; ++segmentIndex) {
			const vertexCount = countList[segmentIndex];
			if (segmentList[segmentIndex] === null) {
				directFloatCount = this.recordBatchDirectSpan(retainedFlush, segmentIndex, startVertex * BATCH_FLOATS_PER_VERTEX, vertexCount * BATCH_FLOATS_PER_VERTEX, directFloatCount);
			}
			startVertex += vertexCount;
		}
	}

	//==============================================================================
	// 고쳐 올릴 범위에 드는 미룬 조각의 정점만 묶음 배열의 제자리에 옮겨 쓰기. (범위 밖의 미룬 조각은 GPU 버퍼에 이미 있어 옮기지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 조각을 적은 남김 칸.
	 * @param { number } rangeCount #batchDirtyRangeList 에 적은 범위 수.
	 */
	writeBatchSegmentsInRanges(retainedFlush, rangeCount) {
		if (this.#batchDeferredSegmentCount === 0) {
			return;
		}
		const segmentList = retainedFlush.segmentList;
		const countList = retainedFlush.countList;
		const deferredList = retainedFlush.deferredList;
		const dirtyRangeList = this.#batchDirtyRangeList;
		const batchVertexData = this.#batchVertexData;
		let rangeIndex = 0;
		let startVertex = 0;
		for (let segmentIndex = 0; segmentIndex < this.#batchSegmentCount && rangeIndex < rangeCount; ++segmentIndex) {
			// 범위는 조각 경계로 지었으므로 조각은 범위 안에 통째로 들거나 밖에 있다.
			while (rangeIndex < rangeCount && dirtyRangeList[rangeIndex * 2 + 1] <= startVertex) {
				rangeIndex += 1;
			}
			if (rangeIndex < rangeCount && deferredList[segmentIndex] && startVertex >= dirtyRangeList[rangeIndex * 2]) {
				batchVertexData.set(segmentList[segmentIndex].worldVertexData, startVertex * BATCH_FLOATS_PER_VERTEX);
			}
			startVertex += countList[segmentIndex];
		}
		this.#batchDeferredSegmentCount = 0;
	}

	//==============================================================================
	// 그린 묶음의 조각 목록을 GPU 버퍼에 든 지난 목록으로 넘기기. (두 목록을 맞바꿔 다음 프레임에 새로 할당하지 않는다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } retainedFlush 그린 남김 칸.
	 */
	swapBatchSegments(retainedFlush) {
		const segmentList = retainedFlush.segmentList;
		const versionList = retainedFlush.versionList;
		const countList = retainedFlush.countList;
		const directOffsetList = retainedFlush.directOffsetList;
		const directVertexData = retainedFlush.directVertexData;
		retainedFlush.segmentList = retainedFlush.previousSegmentList;
		retainedFlush.versionList = retainedFlush.previousVersionList;
		retainedFlush.countList = retainedFlush.previousCountList;
		retainedFlush.directOffsetList = retainedFlush.previousDirectOffsetList;
		retainedFlush.directVertexData = retainedFlush.previousDirectVertexData;
		retainedFlush.previousSegmentList = segmentList;
		retainedFlush.previousVersionList = versionList;
		retainedFlush.previousCountList = countList;
		retainedFlush.previousDirectOffsetList = directOffsetList;
		retainedFlush.previousDirectVertexData = directVertexData;
		retainedFlush.previousSegmentCount = this.#batchSegmentCount;
		retainedFlush.isValid = true;
	}

	//==============================================================================
	// 묶음 배열이 정점 수만큼 들 수 있게 늘리기. (두 배씩, 한도 BATCH_VERTEX_CAPACITY 까지, 쌓인 정점은 옮긴다)
	// - 처음에는 작게 짓고 쓰는 만큼만 늘린다. (std::vector, List<T> 가 자리가 모자랄 때 두 배로 늘리는 것과 같은 꼴)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount 들어야 하는 정점 수. (BATCH_VERTEX_CAPACITY 이하)
	 */
	ensureBatchVertexCapacity(vertexCount) {
		const batchVertexData = this.#batchVertexData;
		if (vertexCount * BATCH_FLOATS_PER_VERTEX <= batchVertexData.length) {
			return;
		}
		let vertexCapacity = batchVertexData.length / BATCH_FLOATS_PER_VERTEX;
		while (vertexCapacity < vertexCount) {
			vertexCapacity *= 2;
		}
		vertexCapacity = System.Math.min(vertexCapacity, BATCH_VERTEX_CAPACITY);
		const grownVertexData = new Float32Array(vertexCapacity * BATCH_FLOATS_PER_VERTEX);
		grownVertexData.set(batchVertexData.subarray(0, this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX));
		this.#batchVertexData = grownVertexData;
	}

	//==============================================================================
	// 묶음에서 텍스처의 칸 번호 찾기. (없으면 -1)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLTexture } texture
	 * @returns { number }
	 */
	findSpriteBatchTextureSlot(texture) {
		const batchTextureList = this.#batchTextureList;
		for (let slotIndex = this.#batchTextureCount - 1; slotIndex >= 0; --slotIndex) {
			if (batchTextureList[slotIndex] === texture) {
				return slotIndex;
			}
		}
		return -1;
	}

	//==============================================================================
	// 스크래치 버텍스(x, y, u, v)를 묶음에 쌓기. (지금 변환으로 디바이스 좌표를 셈하고 색과 틴트를 정점마다 싣는다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 * @param { Color } color
	 */
	appendSpriteBatch(vertexCount, texture, color) {
		const textureSlot = this.prepareSpriteBatch(vertexCount, texture);
		const clipSlot = this.#shaderClipSlot;
		// 기하 캐시를 적는 쓰기는 떠 둔 조각으로, 그 밖의 바로 쓰기는 바로 쓴 구간으로 적는다. (바로 쓰기가 껴도 묶음의 나머지는 남긴다)
		const isCapturing = this.#geometryActiveCache !== null;
		if (this.#batchVertexCount === 0) {
			this.beginBatchSegments();
		}

		// 기본 셰이더와 같은 색 셈을 정점 색 하나로 미리 곱해 둔다.
		const globalAlpha = this.getGlobalAlpha();
		const colorAlpha = color.alpha * globalAlpha;
		const colorRed = color.red * colorAlpha;
		const colorGreen = color.green * colorAlpha;
		const colorBlue = color.blue * colorAlpha;
		const imageTintColor = this.getImageTintColor();
		let tintRed = 0;
		let tintGreen = 0;
		let tintBlue = 0;
		let tintAlpha = 0;
		if (imageTintColor) {
			tintRed = imageTintColor.red;
			tintGreen = imageTintColor.green;
			tintBlue = imageTintColor.blue;
			tintAlpha = imageTintColor.alpha;
		}

		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const vertexData = this.getVertexData();
		const batchVertexData = this.#batchVertexData;
		let sourceOffset = 0;
		let targetOffset = this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX;
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const positionX = vertexData[sourceOffset];
			const positionY = vertexData[sourceOffset + 1];
			batchVertexData[targetOffset] = matrixA * positionX + matrixC * positionY + matrixE;
			batchVertexData[targetOffset + 1] = matrixB * positionX + matrixD * positionY + matrixF;
			batchVertexData[targetOffset + 2] = vertexData[sourceOffset + 2];
			batchVertexData[targetOffset + 3] = vertexData[sourceOffset + 3];
			batchVertexData[targetOffset + 4] = colorRed;
			batchVertexData[targetOffset + 5] = colorGreen;
			batchVertexData[targetOffset + 6] = colorBlue;
			batchVertexData[targetOffset + 7] = colorAlpha;
			batchVertexData[targetOffset + 8] = tintRed;
			batchVertexData[targetOffset + 9] = tintGreen;
			batchVertexData[targetOffset + 10] = tintBlue;
			batchVertexData[targetOffset + 11] = tintAlpha;
			batchVertexData[targetOffset + 12] = textureSlot;
			batchVertexData[targetOffset + 13] = clipSlot;
			sourceOffset += FLOATS_PER_VERTEX;
			targetOffset += BATCH_FLOATS_PER_VERTEX;
		}
		// 기하 캐시를 적는 중이면 넣은 정점을 캐시에도 적는다.
		if (isCapturing) {
			const subAppend = this.captureGeometryAppend(vertexCount, texture, color, textureSlot, clipSlot);
			if (this.#batchRetainedFlush !== null) {
				this.addBatchSegment(subAppend, false);
			}
		}
		else if (this.#batchRetainedFlush !== null) {
			this.addBatchDirectSpan(vertexCount);
		}
		this.#batchVertexCount += vertexCount;
	}

	//==============================================================================
	// 정점 색 쿼드(x, y, u, v, r, g, b, a)를 묶음에 쌓기. (drawColoredQuads 가 고정 블렌딩일 때 부른다)
	// - 정점 색은 그대로 싣고 틴트 칸에 (전역 알파, 0, 0, -1) 을 적어, 묶음 셰이더가 파티클 셰이더와 같은 식으로 셈하게 한다. (화소까지 같게)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 */
	appendColoredQuadsToSpriteBatch(vertexCount, texture) {
		const textureSlot = this.prepareSpriteBatch(vertexCount, texture);
		const clipSlot = this.#shaderClipSlot;
		if (this.#batchVertexCount === 0) {
			this.beginBatchSegments();
		}
		if (this.#batchRetainedFlush !== null) {
			this.addBatchDirectSpan(vertexCount);
		}
		const globalAlpha = this.getGlobalAlpha();
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const particleVertexData = this.#particleVertexData;
		const batchVertexData = this.#batchVertexData;
		let sourceOffset = 0;
		let targetOffset = this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX;
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const positionX = particleVertexData[sourceOffset];
			const positionY = particleVertexData[sourceOffset + 1];
			batchVertexData[targetOffset] = matrixA * positionX + matrixC * positionY + matrixE;
			batchVertexData[targetOffset + 1] = matrixB * positionX + matrixD * positionY + matrixF;
			batchVertexData[targetOffset + 2] = particleVertexData[sourceOffset + 2];
			batchVertexData[targetOffset + 3] = particleVertexData[sourceOffset + 3];
			batchVertexData[targetOffset + 4] = particleVertexData[sourceOffset + 4];
			batchVertexData[targetOffset + 5] = particleVertexData[sourceOffset + 5];
			batchVertexData[targetOffset + 6] = particleVertexData[sourceOffset + 6];
			batchVertexData[targetOffset + 7] = particleVertexData[sourceOffset + 7];
			batchVertexData[targetOffset + 8] = globalAlpha;
			batchVertexData[targetOffset + 9] = 0;
			batchVertexData[targetOffset + 10] = 0;
			batchVertexData[targetOffset + 11] = -1;
			batchVertexData[targetOffset + 12] = textureSlot;
			batchVertexData[targetOffset + 13] = clipSlot;
			sourceOffset += PARTICLE_FLOATS_PER_VERTEX;
			targetOffset += BATCH_FLOATS_PER_VERTEX;
		}
		this.#batchVertexCount += vertexCount;
	}

	//==============================================================================
	// 묶음 셰이더의 유니폼 가운데 바뀐 것만 올리기. (묶음 셰이더를 쓰는 중에 부른다)
	// - 유니폼은 프로그램에 남으므로 묶음마다 같은 투영 행렬과 자르기 사각형을 다시 올리지 않는다. 프레임을 시작할 때 올린 값을 잊는다.
	//==============================================================================
	/**
	 * @private
	 */
	uploadBatchUniforms() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const batchShaderProgram = this.#batchShaderProgram;
		const projectionMatrixArray = this.#projectionMatrixArray;
		const uploadedProjectionMatrixArray = this.#uploadedBatchProjectionMatrixArray;
		let isSameProjection = this.#uploadedBatchFramebufferHeight === this.#appliedViewportHeight;
		for (let index = 0; isSameProjection && index < 9; ++index) {
			isSameProjection = uploadedProjectionMatrixArray[index] === projectionMatrixArray[index];
		}
		if (!isSameProjection) {
			uploadedProjectionMatrixArray.set(projectionMatrixArray);
			this.#uploadedBatchFramebufferHeight = this.#appliedViewportHeight;
			webGL2RenderingContext.uniformMatrix3fv(batchShaderProgram.getUniformLocation("projectionMatrix"), false, projectionMatrixArray);
			webGL2RenderingContext.uniform1f(batchShaderProgram.getUniformLocation("framebufferHeight"), this.#appliedViewportHeight);
		}

		const clipRectData = this.#batchClipRectData;
		const uploadedClipRectData = this.#uploadedBatchClipRectData;
		const clipRectCount = this.#batchClipRectCount;
		const clipValueCount = clipRectCount * 4;
		let isSameClipRect = this.#uploadedBatchClipRectCount >= clipRectCount;
		for (let index = 0; isSameClipRect && index < clipValueCount; ++index) {
			isSameClipRect = uploadedClipRectData[index] === clipRectData[index];
		}
		if (!isSameClipRect) {
			// 앞서 더 많이 올렸으면 뒤의 칸은 그대로 남아 있다.
			for (let index = 0; index < clipValueCount; ++index) {
				uploadedClipRectData[index] = clipRectData[index];
			}
			this.#uploadedBatchClipRectCount = System.Math.max(this.#uploadedBatchClipRectCount, clipRectCount);
			webGL2RenderingContext.uniform4fv(batchShaderProgram.getUniformLocation("clipRectList"), clipRectData, 0, clipValueCount);
		}
	}

	//==============================================================================
	// 쌓인 묶음 그리기. (쌓인 것이 없으면 아무것도 하지 않는다)
	// - 묶음의 텍스처를 0 번부터의 유닛에 묶는다. 쓰지 않는 칸의 유닛에는 흰 텍스처를 묶어, 지난 그리기의 텍스처가 지금 그리는 칸(렌더 타겟)이어도 되먹임이 생기지 않게 한다.
	//==============================================================================
	flushBatch() {
		const batchVertexCount = this.#batchVertexCount;
		if (batchVertexCount <= 0) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.releaseClipScissor();
		this.applyDrawState();

		this.useShaderProgram(this.#batchShaderProgram);
		const retainedFlush = this.#batchRetainedFlush;
		if (retainedFlush === null) {
			// 정점을 바로 쓴 묶음은 남기지 않는다. (이 차례의 남김 칸은 다음 프레임에 다시 올리게 한다)
			if (this.#batchFlushIndex < this.#batchRetainedFlushList.length) {
				this.#batchRetainedFlushList[this.#batchFlushIndex].isValid = false;
			}
			webGL2RenderingContext.bindVertexArray(this.#batchVertexArray);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#batchVertexBuffer);
			// drawVertices 와 같은 까닭으로 bufferSubData 대신 bufferData 로 새 저장소를 잡으며 올린다. (사파리 드로우 콜 동기 대기)
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#batchVertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, batchVertexCount * BATCH_FLOATS_PER_VERTEX);
		}
		else {
			// 조각을 적은 묶음은 이 차례의 남김 칸 버퍼로 그린다. 지난번과 같은 자리의 같은 조각은 올리지 않고, 바뀐 범위만 올린다.
			if (retainedFlush.vertexArray === null) {
				retainedFlush.vertexArray = webGL2RenderingContext.createVertexArray();
				retainedFlush.vertexBuffer = webGL2RenderingContext.createBuffer();
				retainedFlush.bufferVertexCount = 0;
				retainedFlush.isValid = false;
				webGL2RenderingContext.bindVertexArray(retainedFlush.vertexArray);
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, retainedFlush.vertexBuffer);
				this.setupBatchVertexAttributes();
			}
			else {
				webGL2RenderingContext.bindVertexArray(retainedFlush.vertexArray);
			}
			const isPartialUploadable = retainedFlush.isValid && retainedFlush.bufferVertexCount >= batchVertexCount;
			const dirtyRangeCount = isPartialUploadable ? this.collectBatchDirtyRanges(retainedFlush) : -1;
			const dirtyRangeList = this.#batchDirtyRangeList;
			if (dirtyRangeCount === 0) {
				this.#retainedBatchCount += 1;
			}
			else if (dirtyRangeCount < 0 || (dirtyRangeCount === 1 && dirtyRangeList[0] === 0 && dirtyRangeList[1] === batchVertexCount)) {
				// 처음이거나, 지난번보다 정점이 많거나, 모두 바뀌었으면 bufferData 로 새 저장소를 잡으며 모두 올린다. (drawVertices 와 같은 고아 처리)
				if (dirtyRangeCount < 0) {
					this.recordBatchDirectSpans(retainedFlush);
				}
				this.writeBatchSegments(retainedFlush);
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, retainedFlush.vertexBuffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#batchVertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, batchVertexCount * BATCH_FLOATS_PER_VERTEX);
				retainedFlush.bufferVertexCount = batchVertexCount;
			}
			else {
				// 바뀐 범위만 bufferSubData 로 고쳐 올린다. (범위에 드는 미룬 조각만 묶음 배열에 옮긴다)
				// - 크롬, 사파리는 올린 바이트만큼 GPU 프로세스로 넘기므로, 묶음 전체를 bufferData 로 다시 올리는 것보다 넘기는 양이 바뀐 범위로 준다.
				// - 맥과 iOS 의 ANGLE(메탈)은 GPU 가 아직 쓰는 버퍼를 bufferSubData 로 고치면 기다리지 않고, 새 버퍼에 고친 범위를 CPU 로 쓰고 나머지는 GPU 복사로 옮겨 이어 쓴다.
				//   (ANGLE BufferMtl::setSubDataImpl, putDataInNewBufferAndStartUsingNewBuffer) 그래서 drawVertices 의 콜마다 덮어쓰기와 달리 CPU 가 서지 않는다.
				//   부를 때마다 새 버퍼와 복사가 생기므로, 범위는 가까운 것끼리 합치고 BATCH_RETAINED_RANGE_LIMIT 개까지만 부른다.
				this.writeBatchSegmentsInRanges(retainedFlush, dirtyRangeCount);
				const batchVertexData = this.#batchVertexData;
				const strideBytes = BATCH_FLOATS_PER_VERTEX * 4;
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, retainedFlush.vertexBuffer);
				for (let rangeIndex = 0; rangeIndex < dirtyRangeCount; ++rangeIndex) {
					const startVertex = dirtyRangeList[rangeIndex * 2];
					const endVertex = dirtyRangeList[rangeIndex * 2 + 1];
					webGL2RenderingContext.bufferSubData(webGL2RenderingContext.ARRAY_BUFFER, startVertex * strideBytes, batchVertexData, startVertex * BATCH_FLOATS_PER_VERTEX, (endVertex - startVertex) * BATCH_FLOATS_PER_VERTEX);
				}
			}
			this.swapBatchSegments(retainedFlush);
			this.#batchRetainedFlush = null;
			this.#batchSegmentCount = 0;
			this.#batchDeferredSegmentCount = 0;
		}
		this.#batchFlushIndex += 1;
		this.uploadBatchUniforms();

		// 텍스처 묶기. (상태 캐시가 이미 묶였다고 기억하는 유닛은 건너뛴다, 1 번 유닛은 셰이더 섞기의 떠 온 아래와 같이 쓴다)
		const batchTextureList = this.#batchTextureList;
		const textureCount = this.#batchTextureCount;
		this.bindTexture(batchTextureList[0]);
		const whiteTexture = this.getWhiteTexture();
		const webGLStateCache = this.#webGLStateCache;
		let isTextureUnitChanged = false;
		for (let slotIndex = 1; slotIndex < this.#batchTextureSlotCount; ++slotIndex) {
			const texture = slotIndex < textureCount ? batchTextureList[slotIndex] : whiteTexture;
			const textureUnit = webGL2RenderingContext.TEXTURE0 + slotIndex;
			if (webGLStateCache.isTextureBound(textureUnit, webGL2RenderingContext.TEXTURE_2D, texture)) {
				continue;
			}
			webGL2RenderingContext.activeTexture(textureUnit);
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
			isTextureUnitChanged = true;
		}
		if (isTextureUnitChanged) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		}

		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, batchVertexCount);
		this.#drawCallCount += 1;
		this.#drawVertexCount += batchVertexCount;
		this.#batchVertexCount = 0;
		for (let slotIndex = 0; slotIndex < textureCount; ++slotIndex) {
			batchTextureList[slotIndex] = null;
		}
		this.#batchTextureCount = 0;
		this.#batchClipRectCount = 1;
		this.#batchGeneration += 1;

		// 기본 경로 상태 복원.
		// 셰이더 프로그램은 되돌리지 않는다. 다음에 그리는 쪽이 제 프로그램을 쓰게 해, 묶음을 잇달아 그릴 때 프로그램을 오가지 않는다.
		webGL2RenderingContext.bindVertexArray(this.getVertexArray());
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
	}

	//==============================================================================
	// 기하 캐시 켜기 / 끄기. (기본 켜짐)
	// - 켜져 있으면 writeGeometryKey 로 그리기 입력을 알리는 컴포넌트(Paint, UIView, Text 등)가 그린 정점을 컴포넌트마다 캐시해 둔다.
	//   입력, 변환, 투명도가 그대로면 draw 를 부르지 않고 캐시를 묶음에 옮기고, 이동(스크롤 등)만 바뀌면 캐시한 지역 정점에 새 행렬만 곱한다.
	//   (유니티 UGUI 가 Graphic 의 메시를 지역 좌표로 두고 바뀐 것만 다시 짓는 것, 언리얼 Slate Invalidation 과 같은 사상)
	// - 끄면 지난 판처럼 프레임마다 모든 컴포넌트의 draw 를 부른다. (화면 결과는 같다)
	//==============================================================================
	/**
	 * @param { boolean } isGeometryCachingEnabled 켤지.
	 * @example <caption>기하 캐시를 끄고 켜며 재사용 수 보기</caption>
	 * import { Engine, EngineConfiguration, Scene, WorldNode, Paint, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		super.initialize(engine);
	 * 		const boxNode = new WorldNode();
	 * 		boxNode.setLocalPosition(Vector2.create(320, 180));
	 * 		boxNode.setContentSize(Vector2.create(200, 100));
	 * 		boxNode.addComponent(Paint).setColor("#3399ff");
	 * 		this.getRoot().addChild(boxNode);
	 * 	}
	 * 	draw(graphic) {
	 * 		graphic.setGeometryCachingEnabled(true);
	 * 		super.draw(graphic);
	 * 		console.log(graphic.isGeometryCachingEnabled(), graphic.getLastFrameGeometryCacheHitCount());
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setGeometryCachingEnabled(isGeometryCachingEnabled) {
		const isEnabled = isGeometryCachingEnabled === true;
		if (this.#isGeometryCachingEnabled === isEnabled) {
			return;
		}
		this.#isGeometryCachingEnabled = isEnabled;
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 기하 캐시가 켜져 있는지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 켜져 있으면 참.
	 */
	isGeometryCachingEnabled() {
		return this.#isGeometryCachingEnabled;
	}

	//==============================================================================
	// 지난 프레임에 기하 캐시로 그린 컴포넌트 수 반환. (draw 를 부르지 않은 것)
	//==============================================================================
	/**
	 * @returns { number } 캐시를 그대로 옮기거나 새 행렬만 곱해 그린 컴포넌트 수.
	 */
	getLastFrameGeometryCacheHitCount() {
		return this.#lastFrameGeometryCacheHitCount;
	}

	//==============================================================================
	// 지난 프레임에 기하 캐시를 다시 적은 컴포넌트 수 반환. (캐시하는 컴포넌트 가운데 draw 를 부른 것)
	//==============================================================================
	/**
	 * @returns { number } 입력이나 배율, 회전 등이 바뀌어 draw 를 다시 부른 컴포넌트 수.
	 */
	getLastFrameGeometryRebuildCount() {
		return this.#lastFrameGeometryRebuildCount;
	}

	//==============================================================================
	// 지난 프레임에 정점을 다시 올리지 않고 GPU 에 남겨 둔 버퍼로 그린 묶음 수 반환.
	// - 묶음에 넣은 조각(기하 캐시 조각과 판, 캐시 없이 바로 쓴 구간의 정점 값)이 지난 프레임 같은 차례의 묶음과 모두 같으면 정점을 옮기지도 올리지도 않고 드로 콜만 낸다.
	// - 일부만 바뀐 묶음은 바뀐 범위만 bufferSubData 로 고쳐 올리고, 이 수에 들지 않는다.
	//==============================================================================
	/**
	 * @returns { number } 남긴 버퍼로 그린 묶음 수.
	 * @example <caption>멈춘 UI 가 남긴 묶음으로 그려지는지 보기</caption>
	 * import { Engine, EngineConfiguration, Scene, WorldNode, Paint, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		super.initialize(engine);
	 * 		const boxNode = new WorldNode();
	 * 		boxNode.setLocalPosition(Vector2.create(320, 180));
	 * 		boxNode.setContentSize(Vector2.create(200, 100));
	 * 		boxNode.addComponent(Paint).setColor("#3399ff");
	 * 		this.getRoot().addChild(boxNode);
	 * 	}
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		console.log(graphic.getLastFrameRetainedBatchCount(), graphic.getLastFrameDrawCallCount());
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	getLastFrameRetainedBatchCount() {
		return this.#lastFrameRetainedBatchCount;
	}

	//==============================================================================
	// 컴포넌트 그리기. (노드가 컴포넌트마다 부른다, 기하 캐시를 거친다)
	// - 컴포넌트가 writeGeometryKey 로 입력을 알리지 않거나, 캐시가 꺼졌거나, 묶어 그리지 않는 상태면 draw 를 그대로 부른다.
	// - 입력과 그리는 상태(배율, 회전, 섞기, 틴트, 글 방향, 글자 그리는 방식)가 지난번과 같으면:
	//   이동과 투명도도 같으면 캐시한 디바이스 정점을 묶음에 그대로 옮기고, 다르면 캐시한 지역 정점에 지금 행렬과 투명도를 다시 건다.
	//   (스크롤은 부모의 이동만 바뀌므로 자식 컴포넌트는 draw 없이 행렬 곱만 한다, 글은 픽셀 스냅까지 같게 다시 셈한다)
	// - 그 밖에는 draw 를 불러 캐시를 다시 적는다. 그리기 중에 자르기, 층, 섞기 바꾸기 등 묶음 밖의 일을 하면 그 컴포넌트는 캐시하지 않는다.
	//==============================================================================
	/**
	 * @param { Component } component 그릴 컴포넌트.
	 */
	drawComponent(component) {
		if (!this.#isGeometryCachingEnabled || this.#geometryActiveCache !== null || !this.#isBatchingEnabled || this.#shaderProgramOverride !== null || this.#isStencilRecording) {
			component.draw(this);
			return;
		}
		let geometryCache = this.#geometryCacheMap.get(component);
		if (geometryCache === undefined) {
			geometryCache = null;
		}
		if (geometryCache === null) {
			// 처음 보는 컴포넌트는 입력을 알리는지부터 본다. (알리지 않으면 열쇠를 빈 채로 두어 다음부터 바로 그린다)
			geometryCache = createGeometryCache();
			this.#geometryCacheMap.set(component, geometryCache);
		}
		const geometryKey = geometryCache.key;
		geometryKey.begin();
		const isKeyWritten = component.writeGeometryKey(geometryKey) === true;
		const isInputSame = geometryKey.end();
		if (!isKeyWritten) {
			component.draw(this);
			return;
		}

		const transformMatrix = this.#transformMatrix;
		const imageTintColor = this.#imageTintColor;
		let isStateSame = isInputSame && geometryCache.isValid && geometryCache.generation === this.#geometryCacheGeneration;
		isStateSame = isStateSame && geometryCache.blendMode === this.#blendMode && geometryCache.textDirection === this.#textDirection && geometryCache.textRenderMode === this.#textRenderMode && geometryCache.isTextBakeScaleMoving === this.#isTextBakeScaleMoving;
		isStateSame = isStateSame && geometryCache.textWeight === this.#textWeight && geometryCache.textSoftness === this.#textSoftness;
		isStateSame = isStateSame && geometryCache.matrixA === transformMatrix.a && geometryCache.matrixB === transformMatrix.b && geometryCache.matrixC === transformMatrix.c && geometryCache.matrixD === transformMatrix.d;
		if (isStateSame) {
			if (imageTintColor === null) {
				isStateSame = !geometryCache.hasTint;
			}
			else {
				isStateSame = geometryCache.hasTint && geometryCache.tintRed === imageTintColor.red && geometryCache.tintGreen === imageTintColor.green && geometryCache.tintBlue === imageTintColor.blue && geometryCache.tintAlpha === imageTintColor.alpha;
			}
		}
		if (isStateSame) {
			// 묶음 밖의 일을 해 캐시하지 못한 컴포넌트는 입력이 그대로인 동안 적지 않고 그린다.
			if (geometryCache.isBroken) {
				component.draw(this);
				return;
			}
			// 이동이 바뀌는 동안(스크롤 등)은 정점을 떠 두지 않고 셈만 하고, 멈춘 첫 프레임에 한 번 떠 둔 뒤로는 그대로 옮긴다.
			const isPlacementSame = geometryCache.matrixE === transformMatrix.e && geometryCache.matrixF === transformMatrix.f && geometryCache.globalAlpha === this.#globalAlpha;
			let isReplayed = false;
			if (isPlacementSame && !geometryCache.isWorldVertexStale) {
				isReplayed = this.replayGeometryCache(geometryCache);
			}
			else if (geometryCache.isTranslatable) {
				isReplayed = this.retranslateGeometryCache(geometryCache, isPlacementSame);
			}
			if (isReplayed) {
				this.restoreGeometryEndState(geometryCache);
				this.#geometryCacheHitCount += 1;
				return;
			}
		}
		this.recordGeometryCache(geometryCache, component);
	}

	//==============================================================================
	// 컴포넌트의 draw 를 불러 기하 캐시를 다시 적기.
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 * @param { Component } component
	 */
	recordGeometryCache(geometryCache, component) {
		const transformMatrix = this.#transformMatrix;
		const imageTintColor = this.#imageTintColor;
		geometryCache.isValid = false;
		geometryCache.isBroken = false;
		geometryCache.isTranslatable = true;
		geometryCache.isWorldVertexStale = false;
		geometryCache.commandCount = 0;
		geometryCache.generation = this.#geometryCacheGeneration;
		geometryCache.matrixA = transformMatrix.a;
		geometryCache.matrixB = transformMatrix.b;
		geometryCache.matrixC = transformMatrix.c;
		geometryCache.matrixD = transformMatrix.d;
		geometryCache.matrixE = transformMatrix.e;
		geometryCache.matrixF = transformMatrix.f;
		geometryCache.globalAlpha = this.#globalAlpha;
		geometryCache.blendMode = this.#blendMode;
		geometryCache.textDirection = this.#textDirection;
		geometryCache.textRenderMode = this.#textRenderMode;
		geometryCache.textWeight = this.#textWeight;
		geometryCache.textSoftness = this.#textSoftness;
		geometryCache.isTextBakeScaleMoving = this.#isTextBakeScaleMoving;
		geometryCache.hasTint = imageTintColor !== null;
		if (imageTintColor !== null) {
			geometryCache.tintRed = imageTintColor.red;
			geometryCache.tintGreen = imageTintColor.green;
			geometryCache.tintBlue = imageTintColor.blue;
			geometryCache.tintAlpha = imageTintColor.alpha;
		}
		this.#geometryRebuildCount += 1;
		this.#geometryActiveCache = geometryCache;
		try {
			component.draw(this);
		}
		finally {
			this.#geometryActiveCache = null;
			this.#geometryCaptureTarget = null;
		}

		// 그리기가 변환, 투명도, 섞기를 되돌리지 않았으면 자식에게도 번지므로 캐시하지 않는다.
		const endMatrix = this.#transformMatrix;
		const isStateRestored = endMatrix.a === geometryCache.matrixA && endMatrix.b === geometryCache.matrixB && endMatrix.c === geometryCache.matrixC && endMatrix.d === geometryCache.matrixD && endMatrix.e === geometryCache.matrixE && endMatrix.f === geometryCache.matrixF && this.#globalAlpha === geometryCache.globalAlpha && this.#blendMode === geometryCache.blendMode;
		if (!isStateRestored) {
			geometryCache.isBroken = true;
		}
		geometryCache.endFillColor = this.#fillColor;
		geometryCache.endStrokeColor = this.#strokeColor;
		geometryCache.endImageTintColor = this.#imageTintColor;
		geometryCache.endFontString = this.#fontString;
		geometryCache.endTextAlign = this.#textAlign;
		geometryCache.endTextBaseline = this.#textBaseline;
		geometryCache.endTextDirection = this.#textDirection;
		geometryCache.endTextRenderMode = this.#textRenderMode;
		geometryCache.endTextWeight = this.#textWeight;
		geometryCache.endTextSoftness = this.#textSoftness;
		geometryCache.isValid = true;
	}

	//==============================================================================
	// 그리기가 남긴 상태(채우기 색, 글꼴, 정렬 등) 되돌려 적기. (캐시로 그렸을 때 draw 가 남겼을 상태와 같게)
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 */
	restoreGeometryEndState(geometryCache) {
		this.#fillColor = geometryCache.endFillColor;
		this.#strokeColor = geometryCache.endStrokeColor;
		this.#imageTintColor = geometryCache.endImageTintColor;
		this.#fontString = geometryCache.endFontString;
		this.#textAlign = geometryCache.endTextAlign;
		this.#textBaseline = geometryCache.endTextBaseline;
		this.#textDirection = geometryCache.endTextDirection;
		this.#textRenderMode = geometryCache.endTextRenderMode;
		this.#textWeight = geometryCache.endTextWeight;
		this.#textSoftness = geometryCache.endTextSoftness;
	}

	//==============================================================================
	// 기하 캐시를 적는 중이면 캐시하지 못하는 것으로 표시. (자르기, 층, 섞기 바꾸기, 묶지 않는 그리기 등)
	//==============================================================================
	/**
	 * @private
	 */
	breakGeometryRecord() {
		const geometryCache = this.#geometryActiveCache;
		if (geometryCache !== null) {
			geometryCache.isBroken = true;
		}
	}

	//==============================================================================
	// 기하 캐시에 글 명령 하나 열기. (drawTextEntry 가 적는 중에 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry
	 * @param { number } x
	 * @param { number } y
	 * @param { Color | null } color
	 * @param { string } textDirection
	 * @returns { object } 연 명령.
	 */
	beginGeometryTextCommand(entry, x, y, color, textDirection) {
		const geometryCache = this.#geometryActiveCache;
		const geometryCommand = acquireGeometryCommand(geometryCache, GEOMETRY_COMMAND_TEXT);
		geometryCommand.entry = entry;
		geometryCommand.positionX = x;
		geometryCommand.positionY = y;
		geometryCommand.color = color ? color.clone() : null;
		geometryCommand.textDirection = textDirection;
		geometryCommand.textAlign = this.#textAlign;
		geometryCommand.textBaseline = this.#textBaseline;
		geometryCommand.textWeight = this.#textWeight;
		geometryCommand.textSoftness = this.#textSoftness;
		geometryCommand.tintColor = this.#imageTintColor ? this.#imageTintColor.clone() : null;
		this.checkGeometryTranslatable(geometryCache);
		return geometryCommand;
	}

	//==============================================================================
	// 지금 행렬과 투명도가 캐시를 적기 시작한 때와 다르면 이동만으로 다시 옮길 수 없는 것으로 표시. (그리기가 제 변환을 건 때)
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 */
	checkGeometryTranslatable(geometryCache) {
		const transformMatrix = this.#transformMatrix;
		const isBeginState = transformMatrix.a === geometryCache.matrixA && transformMatrix.b === geometryCache.matrixB && transformMatrix.c === geometryCache.matrixC && transformMatrix.d === geometryCache.matrixD && transformMatrix.e === geometryCache.matrixE && transformMatrix.f === geometryCache.matrixF && this.#globalAlpha === geometryCache.globalAlpha;
		if (!isBeginState) {
			geometryCache.isTranslatable = false;
		}
	}

	//==============================================================================
	// 묶음에 넣은 정점을 기하 캐시에 적기. (appendSpriteBatch 가 적는 중에 부른다)
	// - 글 명령 안이면 그 명령에, 아니면 새 그림 명령을 열어 지역 정점, 색, 틴트와 함께 적는다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 * @param { Color } color
	 * @param { number } textureSlot
	 * @param { number } clipSlot
	 * @returns { object } 적은 조각.
	 */
	captureGeometryAppend(vertexCount, texture, color, textureSlot, clipSlot) {
		let geometryCommand = this.#geometryCaptureTarget;
		if (geometryCommand === null) {
			const geometryCache = this.#geometryActiveCache;
			geometryCommand = acquireGeometryCommand(geometryCache, GEOMETRY_COMMAND_SPRITE);
			geometryCommand.texture = texture;
			geometryCommand.vertexCount = vertexCount;
			const localFloatCount = vertexCount * FLOATS_PER_VERTEX;
			if (geometryCommand.localVertexData === null || geometryCommand.localVertexData.length !== localFloatCount) {
				geometryCommand.localVertexData = new Float32Array(localFloatCount);
			}
			geometryCommand.localVertexData.set(this.getVertexData().subarray(0, localFloatCount));
			geometryCommand.isLinearPositionValid = false;
			geometryCommand.color = color.clone();
			geometryCommand.tintColor = this.#imageTintColor ? this.#imageTintColor.clone() : null;
			geometryCommand.atlasEntry = this.#dynamicAtlasDrawEntry;
			this.checkGeometryTranslatable(geometryCache);
		}

		// 넣은 디바이스 정점을 칸 번호까지 그대로 떠 둔다. (같은 묶음 자리면 한 번에 옮긴다)
		const subAppendIndex = geometryCommand.subAppendCount;
		let subAppend = geometryCommand.subAppendList[subAppendIndex];
		if (subAppend === undefined) {
			subAppend = { texture: null, vertexCount: 0, worldVertexData: null, textureSlot: 0, clipSlot: 0, version: 0, segmentBatchGeneration: -1 };
			geometryCommand.subAppendList.push(subAppend);
		}
		// 지금 묶음이 이 조각을 미뤄 두었으면(한 묶음에 같은 컴포넌트를 두 번 그림) 덮어쓰기 전에 옮겨 쓴다.
		if (this.#batchRetainedFlush !== null && subAppend.segmentBatchGeneration === this.#batchGeneration) {
			this.endBatchSegments();
		}
		const worldFloatCount = vertexCount * BATCH_FLOATS_PER_VERTEX;
		if (subAppend.worldVertexData === null || subAppend.worldVertexData.length !== worldFloatCount) {
			subAppend.worldVertexData = new Float32Array(worldFloatCount);
		}
		const startOffset = this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX;
		const worldVertexData = subAppend.worldVertexData;
		const batchVertexData = this.#batchVertexData;
		if (vertexCount > GEOMETRY_COPY_LOOP_VERTEX_COUNT) {
			worldVertexData.set(batchVertexData.subarray(startOffset, startOffset + worldFloatCount));
		}
		else {
			for (let floatIndex = 0; floatIndex < worldFloatCount; ++floatIndex) {
				worldVertexData[floatIndex] = batchVertexData[startOffset + floatIndex];
			}
		}
		subAppend.texture = texture;
		subAppend.vertexCount = vertexCount;
		subAppend.textureSlot = textureSlot;
		subAppend.clipSlot = clipSlot;
		this.#geometryVersionCounter += 1;
		subAppend.version = this.#geometryVersionCounter;
		geometryCommand.subAppendCount = subAppendIndex + 1;
		return subAppend;
	}

	//==============================================================================
	// 글 명령의 엔트리를 글 캐시에서 다시 쓴 것으로 적기. (draw 가 getEntry 로 찾았을 때와 같게 LRU 를 갱신한다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 * @returns { boolean } 모든 엔트리가 아직 글 캐시에 있으면 참. (버려졌으면 다시 적어야 한다)
	 */
	touchGeometryTextEntries(geometryCache) {
		const textStringTextureCache = this.getTextStringTextureCache();
		const commandList = geometryCache.commandList;
		for (let commandIndex = 0; commandIndex < geometryCache.commandCount; ++commandIndex) {
			const geometryCommand = commandList[commandIndex];
			if (geometryCommand.type === GEOMETRY_COMMAND_TEXT && !textStringTextureCache.touchEntry(geometryCommand.entry)) {
				return false;
			}
		}
		return true;
	}

	//==============================================================================
	// 기하 캐시의 디바이스 정점을 묶음에 그대로 옮기기. (변환과 투명도가 적은 때와 같을 때)
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 * @returns { boolean } 옮겼으면 참.
	 */
	replayGeometryCache(geometryCache) {
		if (!this.touchGeometryTextEntries(geometryCache)) {
			return false;
		}
		const commandList = geometryCache.commandList;
		for (let commandIndex = 0; commandIndex < geometryCache.commandCount; ++commandIndex) {
			const geometryCommand = commandList[commandIndex];
			if (geometryCommand.atlasEntry !== null) {
				geometryCommand.atlasEntry.lastUsedFrame = this.#drawFrameNumber;
			}
			const subAppendList = geometryCommand.subAppendList;
			for (let subAppendIndex = 0; subAppendIndex < geometryCommand.subAppendCount; ++subAppendIndex) {
				const subAppend = subAppendList[subAppendIndex];
				const vertexCount = subAppend.vertexCount;
				const textureSlot = this.prepareSpriteBatch(vertexCount, subAppend.texture);
				const clipSlot = this.#shaderClipSlot;
				const worldVertexData = subAppend.worldVertexData;
				if (subAppend.textureSlot !== textureSlot || subAppend.clipSlot !== clipSlot) {
					if (this.#batchRetainedFlush !== null && subAppend.segmentBatchGeneration === this.#batchGeneration) {
						this.endBatchSegments();
					}
					for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
						worldVertexData[vertexIndex * BATCH_FLOATS_PER_VERTEX + 12] = textureSlot;
						worldVertexData[vertexIndex * BATCH_FLOATS_PER_VERTEX + 13] = clipSlot;
					}
					subAppend.textureSlot = textureSlot;
					subAppend.clipSlot = clipSlot;
					this.#geometryVersionCounter += 1;
					subAppend.version = this.#geometryVersionCounter;
				}
				if (this.#batchVertexCount === 0) {
					this.beginBatchSegments();
				}
				const retainedFlush = this.#batchRetainedFlush;
				const isDeferred = retainedFlush !== null && this.#isBatchSegmentDeferring;
				if (retainedFlush !== null) {
					// 미뤄 쌓는 묶음이면 정점을 옮기지 않고 조각만 적는다.
					this.addBatchSegment(subAppend, isDeferred);
				}
				if (!isDeferred) {
					// 정점이 많으면 한 번에 옮기고(memcpy), 적으면 부르는 값이 더 커 하나씩 옮긴다.
					const batchVertexData = this.#batchVertexData;
					const startOffset = this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX;
					if (vertexCount > GEOMETRY_COPY_LOOP_VERTEX_COUNT) {
						batchVertexData.set(worldVertexData, startOffset);
					}
					else {
						const floatCount = vertexCount * BATCH_FLOATS_PER_VERTEX;
						for (let floatIndex = 0; floatIndex < floatCount; ++floatIndex) {
							batchVertexData[startOffset + floatIndex] = worldVertexData[floatIndex];
						}
					}
				}
				this.#batchVertexCount += vertexCount;
			}
		}
		return true;
	}

	//==============================================================================
	// 기하 캐시의 지역 정점에 지금 행렬과 투명도를 다시 걸어 묶음에 넣기. (배율과 회전은 같고 이동이나 투명도만 바뀐 때, 스크롤 등)
	// - 그림 명령은 적어 둔 지역 정점으로 appendSpriteBatch 를, 글 명령은 적어 둔 엔트리로 글리프 쿼드 그리기를 다시 부른다. (draw 를 부른 것과 셈이 같다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCache
	 * @param { boolean } isCapturing 넣은 디바이스 정점을 캐시에 떠 둘지. (이동이 멈춘 첫 프레임만, 움직이는 동안은 셈만 한다)
	 * @returns { boolean } 넣었으면 참.
	 */
	retranslateGeometryCache(geometryCache, isCapturing) {
		if (!this.touchGeometryTextEntries(geometryCache)) {
			return false;
		}
		const commandList = geometryCache.commandList;
		this.#geometryActiveCache = isCapturing ? geometryCache : null;
		try {
			for (let commandIndex = 0; commandIndex < geometryCache.commandCount; ++commandIndex) {
				const geometryCommand = commandList[commandIndex];
				if (geometryCommand.atlasEntry !== null) {
					geometryCommand.atlasEntry.lastUsedFrame = this.#drawFrameNumber;
				}
				if (isCapturing) {
					geometryCommand.subAppendCount = 0;
					this.#geometryCaptureTarget = geometryCommand;
				}
				this.#imageTintColor = geometryCommand.tintColor;
				if (geometryCommand.type === GEOMETRY_COMMAND_SPRITE) {
					if (isCapturing) {
						this.getVertexData().set(geometryCommand.localVertexData);
						this.appendSpriteBatch(geometryCommand.vertexCount, geometryCommand.texture, geometryCommand.color);
					}
					else {
						this.appendTranslatedGeometryCommand(geometryCommand, geometryCache);
					}
				}
				else {
					this.#textAlign = geometryCommand.textAlign;
					this.#textBaseline = geometryCommand.textBaseline;
					this.#textWeight = geometryCommand.textWeight;
					this.#textSoftness = geometryCommand.textSoftness;
					this.writeTextEntryQuads(geometryCommand.entry, geometryCommand.positionX, geometryCommand.positionY, geometryCommand.color, geometryCommand.textDirection);
				}
			}
		}
		finally {
			this.#geometryActiveCache = null;
			this.#geometryCaptureTarget = null;
		}
		const transformMatrix = this.#transformMatrix;
		geometryCache.matrixE = transformMatrix.e;
		geometryCache.matrixF = transformMatrix.f;
		geometryCache.globalAlpha = this.#globalAlpha;
		geometryCache.isWorldVertexStale = !isCapturing;
		return true;
	}

	//==============================================================================
	// 그림 명령을 지금 이동과 투명도로 묶음에 넣기. (이동만 바뀌는 동안 부른다)
	// - 행렬 곱의 앞부분(a * x + c * y, b * x + d * y)을 Float64 로 떠 두고 이동만 더한다.
	//   appendSpriteBatch 와 셈 차례가 같아((a * x + c * y) + e 를 배정밀도로 셈한 뒤 Float32 로 적음) 결과가 비트까지 같다.
	//==============================================================================
	/**
	 * @private
	 * @param { object } geometryCommand
	 * @param { object } geometryCache 명령을 담은 캐시. (행렬 a, b, c, d 를 읽는다)
	 */
	appendTranslatedGeometryCommand(geometryCommand, geometryCache) {
		const vertexCount = geometryCommand.vertexCount;
		const localVertexData = geometryCommand.localVertexData;
		if (!geometryCommand.isLinearPositionValid) {
			const linearFloatCount = vertexCount * 2;
			if (geometryCommand.linearPositionData === null || geometryCommand.linearPositionData.length !== linearFloatCount) {
				geometryCommand.linearPositionData = new Float64Array(linearFloatCount);
			}
			const linearPositionData = geometryCommand.linearPositionData;
			const matrixA = geometryCache.matrixA;
			const matrixB = geometryCache.matrixB;
			const matrixC = geometryCache.matrixC;
			const matrixD = geometryCache.matrixD;
			for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
				const positionX = localVertexData[vertexIndex * FLOATS_PER_VERTEX];
				const positionY = localVertexData[vertexIndex * FLOATS_PER_VERTEX + 1];
				linearPositionData[vertexIndex * 2] = matrixA * positionX + matrixC * positionY;
				linearPositionData[vertexIndex * 2 + 1] = matrixB * positionX + matrixD * positionY;
			}
			geometryCommand.isLinearPositionValid = true;
		}
		const textureSlot = this.prepareSpriteBatch(vertexCount, geometryCommand.texture);
		const clipSlot = this.#shaderClipSlot;
		if (this.#batchVertexCount === 0) {
			this.beginBatchSegments();
		}
		if (this.#batchRetainedFlush !== null) {
			this.addBatchDirectSpan(vertexCount);
		}

		// appendSpriteBatch 와 같은 색 셈.
		const color = geometryCommand.color;
		const colorAlpha = color.alpha * this.#globalAlpha;
		const colorRed = color.red * colorAlpha;
		const colorGreen = color.green * colorAlpha;
		const colorBlue = color.blue * colorAlpha;
		const imageTintColor = geometryCommand.tintColor;
		let tintRed = 0;
		let tintGreen = 0;
		let tintBlue = 0;
		let tintAlpha = 0;
		if (imageTintColor) {
			tintRed = imageTintColor.red;
			tintGreen = imageTintColor.green;
			tintBlue = imageTintColor.blue;
			tintAlpha = imageTintColor.alpha;
		}
		const transformMatrix = this.#transformMatrix;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const linearPositionData = geometryCommand.linearPositionData;
		const batchVertexData = this.#batchVertexData;
		let sourceOffset = 0;
		let targetOffset = this.#batchVertexCount * BATCH_FLOATS_PER_VERTEX;
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			batchVertexData[targetOffset] = linearPositionData[vertexIndex * 2] + matrixE;
			batchVertexData[targetOffset + 1] = linearPositionData[vertexIndex * 2 + 1] + matrixF;
			batchVertexData[targetOffset + 2] = localVertexData[sourceOffset + 2];
			batchVertexData[targetOffset + 3] = localVertexData[sourceOffset + 3];
			batchVertexData[targetOffset + 4] = colorRed;
			batchVertexData[targetOffset + 5] = colorGreen;
			batchVertexData[targetOffset + 6] = colorBlue;
			batchVertexData[targetOffset + 7] = colorAlpha;
			batchVertexData[targetOffset + 8] = tintRed;
			batchVertexData[targetOffset + 9] = tintGreen;
			batchVertexData[targetOffset + 10] = tintBlue;
			batchVertexData[targetOffset + 11] = tintAlpha;
			batchVertexData[targetOffset + 12] = textureSlot;
			batchVertexData[targetOffset + 13] = clipSlot;
			sourceOffset += FLOATS_PER_VERTEX;
			targetOffset += BATCH_FLOATS_PER_VERTEX;
		}
		this.#batchVertexCount += vertexCount;
	}

	//==============================================================================
	// 파티클 배치 자원 준비. (셰이더 / 버텍스 어레이 / 부드러운 원 텍스처)
	//==============================================================================
	/**
	 * @private
	 */
	ensureParticleBatchResources() {
		if (this.#particleShaderProgram) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.#particleShaderProgram = new ShaderProgram(webGL2RenderingContext, PARTICLE_VERTEXSHADER_SOURCE, PARTICLE_FRAGMENTSHADER_SOURCE);
		this.#particleVertexData = new Float32Array(PARTICLE_VERTEX_CAPACITY * PARTICLE_FLOATS_PER_VERTEX);
		this.#particleVertexArray = webGL2RenderingContext.createVertexArray();
		this.#particleVertexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindVertexArray(this.#particleVertexArray);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexData.byteLength, webGL2RenderingContext.DYNAMIC_DRAW);
		const positionLocation = this.#particleShaderProgram.getAttributeLocation("vertexPosition");
		const textureCoordinateLocation = this.#particleShaderProgram.getAttributeLocation("vertexTextureCoordinate");
		const colorLocation = this.#particleShaderProgram.getAttributeLocation("vertexColor");
		const strideBytes = PARTICLE_FLOATS_PER_VERTEX * 4;
		webGL2RenderingContext.enableVertexAttribArray(positionLocation);
		webGL2RenderingContext.vertexAttribPointer(positionLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 0);
		webGL2RenderingContext.enableVertexAttribArray(textureCoordinateLocation);
		webGL2RenderingContext.vertexAttribPointer(textureCoordinateLocation, 2, webGL2RenderingContext.FLOAT, false, strideBytes, 8);
		webGL2RenderingContext.enableVertexAttribArray(colorLocation);
		webGL2RenderingContext.vertexAttribPointer(colorLocation, 4, webGL2RenderingContext.FLOAT, false, strideBytes, 16);
		webGL2RenderingContext.bindVertexArray(null);
		this.useShaderProgram(this.#particleShaderProgram);
		const mainTextureLocation = this.#particleShaderProgram.getUniformLocation("mainTexture");
		webGL2RenderingContext.uniform1i(mainTextureLocation, 0);
		this.applyImageMipmapBias(this.#particleShaderProgram);
		const activeShaderProgram = this.getShaderProgram();
		this.useShaderProgram(activeShaderProgram);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
	}

	//==============================================================================
	// 파티클 배치 버텍스 배열 반환. (필요 시 증설, x, y, u, v, r, g, b, a 인터리브)
	//==============================================================================
	/**
	 * @param { number } minimumFloatCount 적어도 필요한 플로트 수. (모자라면 두 배씩 늘린다)
	 * @returns { Float32Array } 파티클 정점 배열. (정점마다 x, y, u, v, r, g, b, a, 늘리면 새 배열이다)
	 */
	getParticleVertexData(minimumFloatCount) {
		this.ensureParticleBatchResources();
		if (this.#particleVertexData.length < minimumFloatCount) {
			let nextLength = this.#particleVertexData.length;
			while (nextLength < minimumFloatCount) {
				nextLength *= 2;
			}
			this.#particleVertexData = new Float32Array(nextLength);
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexBuffer);
			webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexData.byteLength, webGL2RenderingContext.DYNAMIC_DRAW);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
		}
		return this.#particleVertexData;
	}

	//==============================================================================
	// 파티클 배치 출력. (getParticleVertexData 에 채운 정점을 한 번에 그린다)
	//==============================================================================
	/**
	 * @param { number } vertexCount 그릴 정점 수. (0 이하면 그리지 않는다)
	 * @param { WebGLTexture } texture 쓸 텍스처. (getSoftDiscTexture 같은)
	 * @example <caption>정점마다 색을 실은 쿼드 한 번에 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * const COLOR_LIST = [[1, 0.3, 0.3], [0.3, 1, 0.3], [0.3, 0.5, 1]];
	 * const CORNER_LIST = [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]];
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const quadCount = COLOR_LIST.length;
	 * 		const vertexData = graphic.getParticleVertexData(quadCount * 6 * 8);
	 * 		let offset = 0;
	 * 		for (let quadIndex = 0; quadIndex < quadCount; ++quadIndex) {
	 * 			const leftX = 120 + quadIndex * 150;
	 * 			const topY = 140;
	 * 			const size = 80;
	 * 			const color = COLOR_LIST[quadIndex];
	 * 			for (const corner of CORNER_LIST) {
	 * 				vertexData[offset++] = leftX + corner[0] * size;
	 * 				vertexData[offset++] = topY + corner[1] * size;
	 * 				vertexData[offset++] = corner[0];
	 * 				vertexData[offset++] = corner[1];
	 * 				vertexData[offset++] = color[0];
	 * 				vertexData[offset++] = color[1];
	 * 				vertexData[offset++] = color[2];
	 * 				vertexData[offset++] = 1;
	 * 			}
	 * 		}
	 * 		const softDiscTexture = graphic.getSoftDiscTexture();
	 * 		graphic.drawColoredQuads(quadCount * 6, softDiscTexture);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawColoredQuads(vertexCount, texture) {
		this.breakGeometryRecord();
		if (vertexCount <= 0) {
			return;
		}

		// 고정 블렌딩이면 스프라이트 묶음에 이어 쌓는다. (이미지, 도형, 글자와 같은 드로우 콜에 들어간다)
		const shaderBlendModeIndex = this.getDrawShaderBlendModeIndex();
		const isShaderBlendDraw = shaderBlendModeIndex > 0;
		if (this.#isBatchingEnabled && !isShaderBlendDraw && vertexCount <= BATCH_VERTEX_CAPACITY) {
			this.appendColoredQuadsToSpriteBatch(vertexCount, texture);
			return;
		}
		this.flushBatch();
		this.applyDrawState();
		this.applyClipScissor();
		this.ensureParticleBatchResources();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();

		// 셰이더 섞기 모드는 섞기 프로그램으로 그린다.
		const particleShaderProgram = isShaderBlendDraw ? this.ensureParticleBlendShaderProgram() : this.#particleShaderProgram;
		this.useShaderProgram(particleShaderProgram);
		webGL2RenderingContext.bindVertexArray(this.#particleVertexArray);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexBuffer);
		// drawVertices 와 같은 까닭으로 bufferSubData 대신 bufferData 로 새 저장소를 잡으며 올린다. (사파리 드로우 콜 동기 대기)
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, this.#particleVertexData, webGL2RenderingContext.DYNAMIC_DRAW, 0, vertexCount * PARTICLE_FLOATS_PER_VERTEX);

		const projectionMatrixLocation = particleShaderProgram.getUniformLocation("projectionMatrix");
		webGL2RenderingContext.uniformMatrix3fv(projectionMatrixLocation, false, this.#projectionMatrixArray);
		this.#transformMatrix.writeToFloat32Array(this.#modelMatrixArray);
		const modelMatrixLocation = particleShaderProgram.getUniformLocation("modelMatrix");
		webGL2RenderingContext.uniformMatrix3fv(modelMatrixLocation, false, this.#modelMatrixArray);
		const globalAlphaLocation = particleShaderProgram.getUniformLocation("globalAlpha");
		webGL2RenderingContext.uniform1f(globalAlphaLocation, this.getGlobalAlpha());

		if (isShaderBlendDraw) {
			const blendModeIndexLocation = particleShaderProgram.getUniformLocation("blendModeIndex");
			webGL2RenderingContext.uniform1i(blendModeIndexLocation, shaderBlendModeIndex);
			this.applyShaderBlendCompositeFunction(true);
			this.drawColoredQuadGroups(vertexCount, texture);
			this.applyShaderBlendCompositeFunction(false);
		}
		else {
			this.bindTexture(texture);
			webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, vertexCount);
			this.#drawCallCount += 1;
			this.#drawVertexCount += vertexCount;
		}

		// 기본 경로 상태 복원.
		// 셰이더 프로그램은 되돌리지 않는다. (flushBatch 와 같다, 다음에 그리는 쪽이 제 프로그램을 쓰게 한다)
		webGL2RenderingContext.bindVertexArray(this.getVertexArray());
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.#vertexBuffer);
		this.releaseClipScissor();
	}

	//==============================================================================
	// 올려 둔 파티클 쿼드를 셰이더 섞기로 그리기. (drawColoredQuads 가 섞기 프로그램을 쓰게 한 뒤 부른다)
	// - Canvas2D 처럼 쿼드마다 앞 쿼드가 그린 위에 섞이도록, 서로 겹치지 않는 쿼드를 앞에서부터 모아 그 영역을 한 번 떠 와 함께 그린다.
	//   모은 쿼드와 겹치는 쿼드가 나오거나 SHADER_BLEND_PARTICLE_GROUP_CAPACITY 개가 차면 거기서 끊는다. (모두 겹치면 쿼드 하나에 복사 한 번, 드로우 콜 한 번)
	//==============================================================================
	/**
	 * @private
	 * @param { number } vertexCount
	 * @param { WebGLTexture } texture
	 */
	drawColoredQuadGroups(vertexCount, texture) {
		this.breakGeometryRecord();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const particleVertexData = this.#particleVertexData;
		const quadRect = this.#backdropRect;
		const groupRectList = this.#particleGroupRectList;
		const groupRect = { x: 0, y: 0, width: 0, height: 0 };
		const quadCount = System.Math.floor(vertexCount / 6);
		let groupStartQuadIndex = 0;
		let groupRectCount = 0;
		for (let quadIndex = 0; quadIndex < quadCount; ++quadIndex) {
			const isVisible = this.measureBackdropRect(particleVertexData, PARTICLE_FLOATS_PER_VERTEX, quadIndex * 6, 6, quadRect);
			if (!isVisible) {
				continue;
			}
			let isOverlapped = groupRectCount >= SHADER_BLEND_PARTICLE_GROUP_CAPACITY;
			for (let rectIndex = 0; rectIndex < groupRectCount && !isOverlapped; ++rectIndex) {
				const rect = groupRectList[rectIndex];
				isOverlapped = quadRect.x < rect.x + rect.width && rect.x < quadRect.x + quadRect.width && quadRect.y < rect.y + rect.height && rect.y < quadRect.y + quadRect.height;
			}
			if (isOverlapped) {
				if (groupRectCount > 0) {
					this.drawQuadGroup(framebuffer, groupRect, texture, groupStartQuadIndex, quadIndex);
				}
				groupStartQuadIndex = quadIndex;
				groupRectCount = 0;
			}

			// 영역을 모은다. (모은 영역 전체의 경계 상자를 떠 온다)
			const rect = groupRectList[groupRectCount];
			rect.x = quadRect.x;
			rect.y = quadRect.y;
			rect.width = quadRect.width;
			rect.height = quadRect.height;
			if (groupRectCount === 0) {
				groupRect.x = quadRect.x;
				groupRect.y = quadRect.y;
				groupRect.width = quadRect.width;
				groupRect.height = quadRect.height;
			}
			else {
				const leftX = System.Math.min(groupRect.x, quadRect.x);
				const bottomY = System.Math.min(groupRect.y, quadRect.y);
				const rightX = System.Math.max(groupRect.x + groupRect.width, quadRect.x + quadRect.width);
				const topY = System.Math.max(groupRect.y + groupRect.height, quadRect.y + quadRect.height);
				groupRect.x = leftX;
				groupRect.y = bottomY;
				groupRect.width = rightX - leftX;
				groupRect.height = topY - bottomY;
			}
			groupRectCount += 1;
		}
		if (groupRectCount > 0) {
			this.drawQuadGroup(framebuffer, groupRect, texture, groupStartQuadIndex, quadCount);
		}
	}

	//==============================================================================
	// 모은 파티클 쿼드 한 무리를 떠 온 뒤 그리기. (drawColoredQuadGroups 가 무리마다 부른다, 함수를 새로 만들지 않으려고 메서드로 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer
	 * @param { object } groupRect - 무리의 경계 상자.
	 * @param { WebGLTexture } texture
	 * @param { number } startQuadIndex - 무리의 첫 쿼드.
	 * @param { number } endQuadIndex - 무리의 끝 쿼드. (이 쿼드는 넣지 않는다)
	 */
	drawQuadGroup(framebuffer, groupRect, texture, startQuadIndex, endQuadIndex) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		// 떠 올 칸을 처음 만들 때 0 번 유닛을 쓰므로 그림은 떠 온 뒤에 묶는다.
		this.copyBackdrop(framebuffer, groupRect);
		this.bindTexture(texture);
		const groupVertexCount = (endQuadIndex - startQuadIndex) * 6;
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, startQuadIndex * 6, groupVertexCount);
		this.#drawCallCount += 1;
		this.#drawVertexCount += groupVertexCount;
	}

	//==============================================================================
	// 부드러운 원 텍스처 반환. (가장자리가 잦아드는 64x64 원, 파티클 기본 스프라이트)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 부드러운 원 텍스처. (처음 부를 때 만든다)
	 */
	getSoftDiscTexture() {
		if (this.#softDiscTexture) {
			return this.#softDiscTexture;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const textureSize = 64;
		const pixels = new System.Uint8Array(textureSize * textureSize * 4);
		const halfSize = textureSize * 0.5;
		for (let pixelY = 0; pixelY < textureSize; ++pixelY) {
			for (let pixelX = 0; pixelX < textureSize; ++pixelX) {
				const deltaX = (pixelX + 0.5 - halfSize) / halfSize;
				const deltaY = (pixelY + 0.5 - halfSize) / halfSize;
				const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

				// 중심은 꽉 차고 가장자리에서 부드럽게 사라진다.
				let alphaRatio = 1 - (distance - 0.7) / 0.3;
				alphaRatio = Math.max(0, Math.min(1, alphaRatio));
				alphaRatio = alphaRatio * alphaRatio * (3 - 2 * alphaRatio);
				const byteValue = Math.round(alphaRatio * 255);
				const pixelOffset = (pixelY * textureSize + pixelX) * 4;
				pixels[pixelOffset] = byteValue;
				pixels[pixelOffset + 1] = byteValue;
				pixels[pixelOffset + 2] = byteValue;
				pixels[pixelOffset + 3] = byteValue;
			}
		}
		this.#softDiscTexture = webGL2RenderingContext.createTexture();
		this.bindTexture(this.#softDiscTexture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA, textureSize, textureSize, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		return this.#softDiscTexture;
	}

	//==============================================================================
	// 선 출력.
	// - setStrokeColor()
	//==============================================================================
	/**
	 * @param { Vector2[] } positions 선이 지날 점 목록. (2 개보다 적으면 그리지 않는다)
	 * @param { number } size 선 굵기. (기본 1)
	 */
	drawLine(positions, size = 1) {
		this.drawPolyline(positions, size, false);
	}

	//==============================================================================
	// 닫힌 선 출력. (마지막 점과 첫 점을 잇는 루프)
	// - setStrokeColor()
	//==============================================================================
	/**
	 * @param { Vector2[] } positions 선이 지날 점 목록. (2 개보다 적으면 그리지 않는다)
	 * @param { number } size 선 굵기. (기본 1)
	 */
	drawLineLoop(positions, size = 1) {
		this.drawPolyline(positions, size, true);
	}

	//==============================================================================
	// 폴리라인 출력. (세그먼트별 두께 확장 쿼드)
	// - 꺾인 곳은 Canvas2D 의 lineJoin miter 처럼 잇고(miterLimit 10 을 넘으면 깎아 잇는다), 이웃한 두 쿼드가 꼭짓점을 나눠 가져 틈도 겹침도 없다. (비치는 색의 이음매가 짙어지지 않는다, PolylineStroke)
	//   굵기에 견줘 선분이 짧은 채 거의 되돌아가는 곳과, 이웃하지 않은 선분이 가로지르는 곳은 겹친다.
	// - 정점 버퍼가 차면 쌓인 것을 그리고 비운 뒤 이어 적는다. (점이 많아도 선분을 버리지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2[] } positions 선이 지날 점 목록. (2 개보다 적으면 그리지 않는다)
	 * @param { number } size 선 굵기.
	 * @param { boolean } isClosed 참이면 마지막 점과 첫 점을 잇는다.
	 */
	drawPolyline(positions, size, isClosed) {
		if (!positions || positions.length < 2) {
			return;
		}

		const strokeColor = this.getStrokeColor();
		const whiteTexture = this.getWhiteTexture();
		const vertexData = this.getVertexData();
		const points = compactPolylinePositions(positions, isClosed);
		if (points.length < 2) {
			return;
		}
		const segmentCount = POLYLINE_STROKE.build(points, size / 2, isClosed);
		let segmentIndex = 0;
		while (segmentIndex < segmentCount) {
			segmentIndex = POLYLINE_STROKE.writeVertices(vertexData, segmentIndex);
			this.drawVertices(POLYLINE_STROKE.getVertexCount(), whiteTexture, strokeColor);
		}
	}

	//==============================================================================
	// 사각형 출력.
	// - setFillColor()
	//==============================================================================
	/**
	 * @param { Rect } rect 칠할 사각형.
	 */
	drawRect(rect) {
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;
		const vertexCountOffset = this.writeQuad(0, leftX, topY, rightX, bottomY, 0.5, 0.5, 0.5, 0.5);
		const fillColor = this.getFillColor();
		this.drawVertices(vertexCountOffset / FLOATS_PER_VERTEX, this.getWhiteTexture(), fillColor);
	}

	//==============================================================================
	// 사각형 외곽선 출력. (Canvas2D strokeRect 대응, 선 중심이 경계선 위)
	// - setStrokeColor()
	//==============================================================================
	/**
	 * @param { Rect } rect 테를 그릴 사각형.
	 * @param { number } lineWidth 선 굵기. (기본 1)
	 */
	drawStrokeRect(rect, lineWidth = 1) {
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;
		const positions = [
			Vector2.create(leftX, topY),
			Vector2.create(rightX, topY),
			Vector2.create(rightX, bottomY),
			Vector2.create(leftX, bottomY),
		];
		this.drawLineLoop(positions, lineWidth);
	}

	//==============================================================================
	// 라운드 사각형 경로 좌표 목록 생성. (시계 방향, 볼록 다각형)
	//==============================================================================
	/**
	 * @param { Rect } rect 사각형.
	 * @param { number } roundSize 모서리 반지름. (짧은 변의 반을 넘으면 반으로 자른다)
	 * @returns { Vector2[] } 경로의 점 목록. (새 배열)
	 */
	buildRoundRectPositions(rect, roundSize) {
		const positionCount = this.writeRoundRectPositionData(rect, roundSize, CORNER_SEGMENT_COUNT);
		const positions = [];
		for (let positionIndex = 0; positionIndex < positionCount; ++positionIndex) {
			const positionX = ROUND_RECT_POSITION_DATA[positionIndex * 2];
			const positionY = ROUND_RECT_POSITION_DATA[positionIndex * 2 + 1];
			positions.push(Vector2.create(positionX, positionY));
		}
		return positions;
	}

	//==============================================================================
	// 라운드 사각형 경로 좌표를 ROUND_RECT_POSITION_DATA 에 적는다. (시계 방향, 볼록 다각형, x, y 차례)
	// - 분할 수가 처음 값(8)이면 점마다의 cos / sin 은 처음에 구해 둔 표를 쓴다.
	//==============================================================================
	/**
	 * @param { Rect } rect 사각형.
	 * @param { number } roundSize 모서리 반지름. (짧은 변의 반을 넘으면 반으로 자른다)
	 * @param { number } [cornerSegmentCount] 코너마다의 분할 수. (주지 않으면 화면에서의 반지름을 따른다, readCornerSegmentCount)
	 * @returns { number } 적은 점 수. (코너 4 개 x (분할 수 + 1))
	 */
	writeRoundRectPositionData(rect, roundSize, cornerSegmentCount = undefined) {
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;
		const clampedRoundSize = Math.min(roundSize, Math.min(Math.abs(rect.size.x), Math.abs(rect.size.y)) / 2);
		if (cornerSegmentCount === undefined) {
			cornerSegmentCount = readCornerSegmentCount(clampedRoundSize * this.#transformMatrix.getMaximumScale());
		}
		const isTableUsed = cornerSegmentCount === CORNER_SEGMENT_COUNT;

		// 코너 중심 4개. (우상 → 우하 → 좌하 → 좌상)
		const rightCenterX = rightX - clampedRoundSize;
		const leftCenterX = leftX + clampedRoundSize;
		const topCenterY = topY + clampedRoundSize;
		const bottomCenterY = bottomY - clampedRoundSize;
		for (let cornerIndex = 0; cornerIndex < 4; ++cornerIndex) {
			let centerX = leftCenterX;
			if (cornerIndex < 2) {
				centerX = rightCenterX;
			}
			let centerY = topCenterY;
			if (cornerIndex === 1 || cornerIndex === 2) {
				centerY = bottomCenterY;
			}
			for (let segmentIndex = 0; segmentIndex <= cornerSegmentCount; ++segmentIndex) {
				const positionIndex = cornerIndex * (cornerSegmentCount + 1) + segmentIndex;
				let cosine = 0;
				let sine = 0;
				if (isTableUsed) {
					cosine = ROUND_RECT_COSINE_TABLE[positionIndex];
					sine = ROUND_RECT_SINE_TABLE[positionIndex];
				}
				else {
					const radian = ROUND_RECT_CORNER_START_RADIAN_LIST[cornerIndex] + (Math.PI / 2) * (segmentIndex / cornerSegmentCount);
					cosine = Math.cos(radian);
					sine = Math.sin(radian);
				}
				ROUND_RECT_POSITION_DATA[positionIndex * 2] = centerX + cosine * clampedRoundSize;
				ROUND_RECT_POSITION_DATA[positionIndex * 2 + 1] = centerY + sine * clampedRoundSize;
			}
		}
		roundRectPositionCount = 4 * (cornerSegmentCount + 1);
		return roundRectPositionCount;
	}

	//==============================================================================
	// 볼록 다각형 채움 출력. (첫 점 기준 팬 분할)
	// - 정점 버퍼가 차면 쌓인 삼각형을 그리고 비운 뒤 이어 적는다. (점이 많아도 삼각형을 버리지 않는다)
	//==============================================================================
	/**
	 * @param { Vector2[] } positions 볼록 다각형의 점 목록. (3 개보다 적으면 그리지 않는다)
	 * @param { Color } color 칠할 색.
	 */
	drawConvexPolygon(positions, color) {
		if (!positions || positions.length < 3) {
			return;
		}

		const whiteTexture = this.getWhiteTexture();
		const vertexData = this.getVertexData();
		let offset = 0;
		let vertexCount = 0;
		const firstPosition = positions[0];
		for (let positionIndex = 1; positionIndex < positions.length - 1; ++positionIndex) {
			if ((vertexCount + 3) * FLOATS_PER_VERTEX > vertexData.length) {
				this.drawVertices(vertexCount, whiteTexture, color);
				offset = 0;
				vertexCount = 0;
			}
			const secondPosition = positions[positionIndex];
			const thirdPosition = positions[positionIndex + 1];
			vertexData[offset++] = firstPosition.x;
			vertexData[offset++] = firstPosition.y;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = secondPosition.x;
			vertexData[offset++] = secondPosition.y;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = thirdPosition.x;
			vertexData[offset++] = thirdPosition.y;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexCount += 3;
		}

		this.drawVertices(vertexCount, whiteTexture, color);
	}

	//==============================================================================
	// 라운드 사각형 출력.
	// - setFillColor()
	//==============================================================================
	/**
	 * @param { Rect } rect 칠할 사각형.
	 * @param { number } roundSize 모서리 반지름. (0 이하면 각진 사각형, 짧은 변의 반을 넘으면 반으로 자른다)
	 */
	drawRoundRect(rect, roundSize) {
		if (roundSize > 0) {
			// 점 배열을 만들지 않고 적어 둔 좌표로 바로 그린다.
			const positionCount = this.writeRoundRectPositionData(rect, roundSize);
			const fillColor = this.getFillColor();
			this.drawRoundRectPositionData(fillColor, positionCount);
		}
		else {
			this.drawRect(rect);
		}
	}

	//==============================================================================
	// ROUND_RECT_POSITION_DATA 에 적힌 라운드 사각형 채움 출력. (첫 점 기준 팬 분할, drawConvexPolygon 과 같은 삼각형)
	//==============================================================================
	/**
	 * @param { Color } color 칠할 색.
	 * @param { number } [positionCount] 적힌 점 수. (writeRoundRectPositionData 의 돌려줌, 주지 않으면 마지막으로 적은 수)
	 */
	drawRoundRectPositionData(color, positionCount = roundRectPositionCount) {
		const vertexData = this.getVertexData();
		let offset = 0;
		let vertexCount = 0;
		const firstX = ROUND_RECT_POSITION_DATA[0];
		const firstY = ROUND_RECT_POSITION_DATA[1];
		for (let positionIndex = 1; positionIndex < positionCount - 1; ++positionIndex) {
			if ((vertexCount + 3) * FLOATS_PER_VERTEX > vertexData.length) {
				break;
			}
			vertexData[offset++] = firstX;
			vertexData[offset++] = firstY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = ROUND_RECT_POSITION_DATA[positionIndex * 2];
			vertexData[offset++] = ROUND_RECT_POSITION_DATA[positionIndex * 2 + 1];
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = ROUND_RECT_POSITION_DATA[positionIndex * 2 + 2];
			vertexData[offset++] = ROUND_RECT_POSITION_DATA[positionIndex * 2 + 3];
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexCount += 3;
		}

		this.drawVertices(vertexCount, this.getWhiteTexture(), color);
	}

	//==============================================================================
	// 선형 그러데이션으로 라운드 사각형 출력. (CSS linear-gradient, Canvas2D createLinearGradient 와 같은 색)
	// - 그러데이션 선은 사각형 가운데를 지나 각도 쪽으로 놓이고, 길이는 네 귀퉁이가 자리 0 과 1 에 닿는 길이다. (CSS 와 같다)
	// - 판(drawRoundRect 와 같은 점의 볼록 다각형)을 색 멈춤 자리의 선으로 잘라 띠마다 첫 점 기준 팬으로 나누고, 꼭짓점에 그 자리의 색을 싣는다.
	//   띠 안에서 색은 자리의 일차 함수라 꼭짓점 색 보간이 화소마다 셈한 색과 같다. (멈춤 사이를 더 나누지 않는다, 멈춤이 0 과 1 의 둘이면 자르지 않는다)
	// - 정점 색 쿼드(drawColoredQuads)로 그려 스프라이트 묶음에 이어 쌓인다. 채우기 색은 쓰지도 바꾸지도 않는다.
	//==============================================================================
	/**
	 * @param { Rect } rect 칠할 사각형.
	 * @param { number } roundSize 모서리 반지름. (0 이하면 각진 사각형, 짧은 변의 반을 넘으면 반으로 자른다)
	 * @param { LinearGradient } linearGradient 칠할 그러데이션. (색 멈춤이 없거나 그러데이션 선의 길이가 0 이면 그리지 않는다)
	 * @example <caption>위에서 아래로 두 색인 둥근 판</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, LinearGradient } from "./build/vanilla.js";
	 *
	 * const linearGradient = LinearGradient.create("#3366ff", "#99ccff");
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.drawRoundRectWithLinearGradient(Rect.create(220, 120, 200, 120), 16, linearGradient);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawRoundRectWithLinearGradient(rect, roundSize, linearGradient) {
		const colorStopCount = linearGradient.getColorStopCount();
		if (colorStopCount === 0) {
			return;
		}

		// 그러데이션 선의 쪽. (CSS 각도, 직각은 셈의 오차 없는 값)
		const width = rect.size.x;
		const height = rect.size.y;
		const angle = linearGradient.getAngle();
		const normalizedAngle = ((angle % 360) + 360) % 360;
		let directionX = 0;
		let directionY = 0;
		if (normalizedAngle === 0) {
			directionY = -1;
		}
		else if (normalizedAngle === 90) {
			directionX = 1;
		}
		else if (normalizedAngle === 180) {
			directionY = 1;
		}
		else if (normalizedAngle === 270) {
			directionX = -1;
		}
		else {
			const radian = normalizedAngle * System.Math.PI / 180;
			directionX = System.Math.sin(radian);
			directionY = -System.Math.cos(radian);
		}
		const gradientLength = System.Math.abs(width * directionX) + System.Math.abs(height * directionY);
		if (!(gradientLength > 0)) {
			return;
		}
		const centerX = rect.position.x + width * 0.5;
		const centerY = rect.position.y + height * 0.5;

		// 판의 점과 점마다의 그러데이션 자리. (둥근 사각형은 drawRoundRect 와 같은 점, 아니면 네 귀퉁이)
		const sourceData = GRADIENT_SOURCE_POLYGON_DATA;
		let sourceCount = 0;
		if (roundSize > 0) {
			sourceCount = this.writeRoundRectPositionData(rect, roundSize);
			for (let positionIndex = 0; positionIndex < sourceCount; ++positionIndex) {
				sourceData[positionIndex * 3] = ROUND_RECT_POSITION_DATA[positionIndex * 2];
				sourceData[positionIndex * 3 + 1] = ROUND_RECT_POSITION_DATA[positionIndex * 2 + 1];
			}
		}
		else {
			const leftX = rect.position.x;
			const topY = rect.position.y;
			const rightX = leftX + width;
			const bottomY = topY + height;
			sourceData[0] = leftX;
			sourceData[1] = topY;
			sourceData[3] = rightX;
			sourceData[4] = topY;
			sourceData[6] = rightX;
			sourceData[7] = bottomY;
			sourceData[9] = leftX;
			sourceData[10] = bottomY;
			sourceCount = 4;
		}
		let minimumOffset = System.Infinity;
		let maximumOffset = -System.Infinity;
		for (let pointIndex = 0; pointIndex < sourceCount; ++pointIndex) {
			const pointX = sourceData[pointIndex * 3];
			const pointY = sourceData[pointIndex * 3 + 1];
			const offset = ((pointX - centerX) * directionX + (pointY - centerY) * directionY) / gradientLength + 0.5;
			sourceData[pointIndex * 3 + 2] = offset;
			minimumOffset = System.Math.min(minimumOffset, offset);
			maximumOffset = System.Math.max(maximumOffset, offset);
		}

		// 띠마다 판을 잘라 팬으로 적는다. (첫 띠는 첫 멈춤 앞, 끝 띠는 끝 멈춤 뒤라 한 색, 그 사이 띠는 두 멈춤 사이를 곧게 섞는다)
		const whiteTexture = this.getWhiteTexture();
		const vertexData = this.getParticleVertexData(GRADIENT_VERTEX_CHUNK * PARTICLE_FLOATS_PER_VERTEX);
		let vertexCount = 0;
		for (let bandIndex = 0; bandIndex <= colorStopCount; ++bandIndex) {
			const isFirstBand = bandIndex === 0;
			const isLastBand = bandIndex === colorStopCount;
			const lowerOffset = isFirstBand ? -System.Infinity : linearGradient.getColorStopOffset(bandIndex - 1);
			const upperOffset = isLastBand ? System.Infinity : linearGradient.getColorStopOffset(bandIndex);
			// 판과 겹치지 않거나 너비가 없는 띠는 건너뛴다.
			if (upperOffset <= lowerOffset || upperOffset <= minimumOffset + GRADIENT_OFFSET_EPSILON || lowerOffset >= maximumOffset - GRADIENT_OFFSET_EPSILON) {
				continue;
			}
			let bandData = sourceData;
			let bandCount = sourceCount;
			if (lowerOffset > minimumOffset + GRADIENT_OFFSET_EPSILON) {
				bandCount = clipGradientPolygon(bandData, bandCount, GRADIENT_LOWER_POLYGON_DATA, lowerOffset, true);
				bandData = GRADIENT_LOWER_POLYGON_DATA;
			}
			if (upperOffset < maximumOffset - GRADIENT_OFFSET_EPSILON) {
				bandCount = clipGradientPolygon(bandData, bandCount, GRADIENT_BAND_POLYGON_DATA, upperOffset, false);
				bandData = GRADIENT_BAND_POLYGON_DATA;
			}
			if (bandCount < 3) {
				continue;
			}

			// 띠 양 끝의 색.
			const lowerColor = linearGradient.getColorStopColor(isFirstBand ? 0 : bandIndex - 1);
			const upperColor = linearGradient.getColorStopColor(isLastBand ? colorStopCount - 1 : bandIndex);
			const isSingleColor = isFirstBand || isLastBand;
			const bandLength = upperOffset - lowerOffset;

			// 정점 칸이 모자라면 적은 것을 먼저 그린다. (넓이 0 의 삼각형 하나를 붙일 자리를 남긴다)
			const bandVertexCount = (bandCount - 2) * 3;
			if (vertexCount + bandVertexCount + 3 > GRADIENT_VERTEX_CHUNK) {
				drawGradientVertices(this, vertexData, vertexCount, whiteTexture);
				vertexCount = 0;
			}
			for (let triangleIndex = 1; triangleIndex < bandCount - 1; ++triangleIndex) {
				for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
					let pointIndex = 0;
					if (cornerIndex > 0) {
						pointIndex = triangleIndex + cornerIndex - 1;
					}
					let ratio = 0;
					if (!isSingleColor) {
						ratio = (bandData[pointIndex * 3 + 2] - lowerOffset) / bandLength;
						ratio = System.Math.min(System.Math.max(ratio, 0), 1);
					}
					const targetOffset = vertexCount * PARTICLE_FLOATS_PER_VERTEX;
					vertexData[targetOffset] = bandData[pointIndex * 3];
					vertexData[targetOffset + 1] = bandData[pointIndex * 3 + 1];
					vertexData[targetOffset + 2] = 0.5;
					vertexData[targetOffset + 3] = 0.5;
					vertexData[targetOffset + 4] = lowerColor.red * (1 - ratio) + upperColor.red * ratio;
					vertexData[targetOffset + 5] = lowerColor.green * (1 - ratio) + upperColor.green * ratio;
					vertexData[targetOffset + 6] = lowerColor.blue * (1 - ratio) + upperColor.blue * ratio;
					vertexData[targetOffset + 7] = lowerColor.alpha * (1 - ratio) + upperColor.alpha * ratio;
					vertexCount += 1;
				}
			}
		}
		drawGradientVertices(this, vertexData, vertexCount, whiteTexture);
	}

	//==============================================================================
	// 라운드 사각형 외곽선 출력.
	// - setStrokeColor()
	//==============================================================================
	/**
	 * @param { Rect } rect 테를 그릴 사각형.
	 * @param { number } roundSize 모서리 반지름. (0 이하면 각진 사각형, 짧은 변의 반을 넘으면 반으로 자른다)
	 * @param { number } lineWidth 선 굵기. (기본 1)
	 */
	drawStrokeRoundRect(rect, roundSize, lineWidth = 1) {
		if (roundSize > 0) {
			const positionCount = this.writeRoundRectPositionData(rect, roundSize);
			const positions = [];
			for (let positionIndex = 0; positionIndex < positionCount; ++positionIndex) {
				positions.push(Vector2.create(ROUND_RECT_POSITION_DATA[positionIndex * 2], ROUND_RECT_POSITION_DATA[positionIndex * 2 + 1]));
			}
			this.drawLineLoop(positions, lineWidth);
		}
		else {
			this.drawStrokeRect(rect, lineWidth);
		}
	}

	//==============================================================================
	// UI 뒤 흐림 켜기 설정. (품질 설정, 끄면 drawBackdropBlur 가 그리지 않고 BackdropBlur 는 대신 칠할 색을 칠한다)
	//==============================================================================
	/**
	 * @param { boolean } isBackdropBlurEnabled 그리면 참. (처음 참, 언리얼 Slate.ForceBackgroundBlurLowQualityOverride 의 반대)
	 */
	setBackdropBlurEnabled(isBackdropBlurEnabled) {
		this.#isBackdropBlurEnabledQualityFollowing = false;
		this.#isBackdropBlurEnabled = isBackdropBlurEnabled === true;
	}

	//==============================================================================
	// UI 뒤 흐림 켜기 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 그리면 참.
	 */
	isBackdropBlurEnabled() {
		return this.#isBackdropBlurEnabled;
	}

	//==============================================================================
	// UI 뒤 흐림의 해상도 배율 설정. (품질 설정, 흐림을 셈할 칸을 화면 화소의 이 배율로 시작한다)
	// - 큰 시그마는 배율과 관계없이 한 패스의 시그마가 4 텍셀 안에 들 때까지 반씩 줄인다. 배율은 작은 시그마까지 줄여 값을 아낄 때 쓴다. (1 보다 작으면 크롬과 화소가 달라진다)
	//==============================================================================
	/**
	 * @param { number } resolutionScale 해상도 배율. (1 / 16 ~ 1 로 자른다, 유한한 수가 아니거나 0 이하면 무시한다, 처음 1)
	 */
	setBackdropBlurResolutionScale(resolutionScale) {
		if (!System.Number.isFinite(resolutionScale) || resolutionScale <= 0) {
			return;
		}
		this.#isBackdropBlurResolutionScaleQualityFollowing = false;
		this.#backdropBlurResolutionScale = System.Math.min(System.Math.max(resolutionScale, 1 / 16), 1);
	}

	//==============================================================================
	// UI 뒤 흐림 품질 항목을 따를지 설정. (유니티 카메라의 'Use settings from Render Pipeline Asset' 꼴)
	// - 그래픽이 따르는 항목은 backdropBlurEnabled 와 backdropBlurResolutionScale 둘이다. 다른 항목은 무시한다.
	// - setBackdropBlurEnabled, setBackdropBlurResolutionScale 을 부르면 그 항목은 따르지 않고 준 값을 쓴다.
	// - true 면 다음 프레임 머리에서 품질 설정의 지금 값을 다시 건다. false 면 지금 값을 그대로 둔다.
	//==============================================================================
	/**
	 * @param { string } item 품질 항목. (QualityItem.backdropBlurEnabled, QualityItem.backdropBlurResolutionScale)
	 * @param { boolean } isFollowing 따를지.
	 * @example <caption>UI 뒤 흐림 켜기를 게임이 정했다가 다시 품질 단계에 맡기기</caption>
	 * import { Engine, EngineConfiguration, QualityItem } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * const graphic = engine.getGraphic();
	 * graphic.setBackdropBlurEnabled(false);
	 * graphic.setQualityFollowing(QualityItem.backdropBlurEnabled, true);
	 * console.log(graphic.isQualityFollowing(QualityItem.backdropBlurEnabled));
	 */
	setQualityFollowing(item, isFollowing) {
		if (item === QualityItem.backdropBlurEnabled) {
			this.#isBackdropBlurEnabledQualityFollowing = isFollowing === true;
		}
		else if (item === QualityItem.backdropBlurResolutionScale) {
			this.#isBackdropBlurResolutionScaleQualityFollowing = isFollowing === true;
		}
		else {
			return;
		}
		if (isFollowing === true) {
			this.#appliedBackdropBlurQualityChangeSerial = -1;
		}
	}

	//==============================================================================
	// UI 뒤 흐림 품질 항목을 따르는지 반환.
	//==============================================================================
	/**
	 * @param { string } item 품질 항목.
	 * @returns { boolean } 따르면 true. (그래픽이 따르지 않는 항목이면 false)
	 */
	isQualityFollowing(item) {
		if (item === QualityItem.backdropBlurEnabled) {
			return this.#isBackdropBlurEnabledQualityFollowing;
		}
		if (item === QualityItem.backdropBlurResolutionScale) {
			return this.#isBackdropBlurResolutionScaleQualityFollowing;
		}
		return false;
	}

	//==============================================================================
	// 품질 설정 따르기. (엔진이 프레임 머리에 부른다, 바뀜 차례 번호가 달라졌을 때만 따르는 항목을 건다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } qualitySettings QualitySettings.
	 */
	followQualitySettings(qualitySettings) {
		const changeSerial = qualitySettings.getChangeSerial();
		if (changeSerial === this.#appliedBackdropBlurQualityChangeSerial) {
			return;
		}
		this.#appliedBackdropBlurQualityChangeSerial = changeSerial;
		if (this.#isBackdropBlurEnabledQualityFollowing) {
			this.#isBackdropBlurEnabled = qualitySettings.getValue(QualityItem.backdropBlurEnabled) === true;
		}
		if (this.#isBackdropBlurResolutionScaleQualityFollowing) {
			this.#backdropBlurResolutionScale = qualitySettings.getValue(QualityItem.backdropBlurResolutionScale);
		}
	}

	//==============================================================================
	// UI 뒤 흐림의 해상도 배율 반환.
	//==============================================================================
	/**
	 * @returns { number } 해상도 배율.
	 */
	getBackdropBlurResolutionScale() {
		return this.#backdropBlurResolutionScale;
	}

	//==============================================================================
	// UI 뒤 흐림 그리기. (사각형 아래의 지금 화면을 흐려 그 꼴로 깐다, CSS backdrop-filter: blur(), 언리얼 UMG Background Blur)
	// - 사각형의 화면 경계 상자(화소 경계로 넓히고 화면으로 자른 것)를 지금 프레임버퍼에서 떠 오고, 그 밖은 경계에서 거울로 비춰 흐린다. (크롬과 같다)
	//   흐린 그림은 지금 변환, 전역 투명도, 섞기 모드, 자르기를 지켜 깐다. 각진 판은 사각형 두 삼각형으로 깐다.
	//   둥근 판은 흐린 칸에 둥근 네모의 해석적 덮임(화소 가운데에서 잰 부호 거리, 가장자리 1.5 화소에 걸쳐 부드럽게)을 곱한 영역 칸을 깐다.
	//   (삼각형과 멀티샘플로 내는 가장자리는 GPU 와 드라이버마다 표본 자리가 달라 두 엔진과 크롬이 어긋난다, 해석적 덮임은 같은 셈이면 같은 값이다)
	//   깔 때는 덮임이 0 보다 큰 화소만 화소 경계의 사각형으로 덮는다. (영역 줄마다 그 구간을 CPU 에서 같은 셈으로 찾고, 구간이 같은 줄은 하나로 잇는다)
	//   덮임 0 인 화소(둥근 꼴 밖의 영역 귀퉁이)는 그림이 덮은 자리가 아니라서 섞기 모드 다섯(source-in 같은, 덮은 자리만 바꾼다)에서도 그대로다.
	//   그 다섯 모드는 덮임을 원본 알파로 곱해서는 가장자리가 바탕을 지우므로, 떠 온 바탕과 그 모드로 섞은 값을 덮임 비율로 바탕과 이은 칸을 copy 섞기로 깐다.
	//   (엔진 둥근 네모의 멀티샘플 가장자리, 스키아와 같은 뜻, 다른 모드는 덮임을 원본 알파로 곱한 것이 그와 같다)
	// - 앞서 그린 것을 흐리고, 깐 그림은 묶음에 이어 쌓인다. 투명도 층(beginOpacityLayer) 안이면 그 층에 그린 것만 흐린다. (CSS 의 Backdrop Root 와 같다)
	//   묶어 둔 것은 영역에 닿을 때만 먼저 그린다. 닿지 않으면 남겨 두어, 겹치지 않는 판 여럿의 흐림 패스가 화면 그리기를 사이사이 끊지 않는다.
	// - 시그마는 지금 변환의 축 배율을 곱해 화소로 바꾼다. (돌린 사각형은 경계 상자를 화면 축으로 흐린다)
	// - 셈과 값: 축마다 배율(4 / 시그마 와 해상도 배율 가운데 작은 것)까지 가운데를 기준으로 반씩 줄여 가로, 세로 가우스로 흐린다. (크롬 스키아와 같은 단계)
	//   떠 오기 한 번, 줄이기 패스(두 단계를 한 패스로 몬다, 시그마 4 이하는 0, 12 는 1, 40 은 2), 가우스 둘, 그리기 하나다.
	//   둥근 판은 줄이지 않으면 마지막 가우스가 덮임을 곱하고, 줄였으면 영역 크기로 늘려 읽으며 덮임을 곱하는 가리기 패스 하나가 더 든다.
	//   섞기 모드 다섯의 둥근 판은 가리기 대신 바탕 섞기 패스 하나가 들고, 그 앞뒤로 묶음을 한 번씩 그린다.
	//   GPU 범위 이름은 backdropBlur 다. (프레임 프로파일러)
	//==============================================================================
	/**
	 * @param { Rect } rect 깔 사각형. (지금 변환 좌표)
	 * @param { number } roundSize 모서리 반지름. (0 이하면 각진 사각형, 짧은 변의 반을 넘으면 반으로 자른다)
	 * @param { number } sigma 흐림 시그마. (지금 변환 좌표, CSS blur() 의 길이와 같은 뜻, 화소로 바꿔 0.03 이하면 그리지 않는다)
	 * @returns { boolean } 흐린 화면을 깔았으면 참. (꺼졌거나, 화면 밖이거나, 흐림이 없거나, 크기가 없으면 거짓)
	 * @example <caption>그림 위에 흐린 둥근 판 깔기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setFillColor("#3366ff");
	 * 		graphic.drawCircle(Vector2.create(320, 180), 120);
	 * 		graphic.drawBackdropBlur(Rect.create(200, 120, 240, 120), 16, 12);
	 * 		graphic.setFillColor("rgba(255, 255, 255, 0.3)");
	 * 		graphic.drawRoundRect(Rect.create(200, 120, 240, 120), 16);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawBackdropBlur(rect, roundSize, sigma) {
		if (!this.#isBackdropBlurEnabled || this.#isStencilRecording || !(sigma > 0) || !(rect.size.x > 0) || !(rect.size.y > 0)) {
			return false;
		}
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const matrixE = transformMatrix.e;
		const matrixF = transformMatrix.f;
		const sigmaX = sigma * System.Math.hypot(matrixA, matrixB);
		const sigmaY = sigma * System.Math.hypot(matrixC, matrixD);
		if (sigmaX <= BACKDROP_BLUR_IDENTITY_SIGMA && sigmaY <= BACKDROP_BLUR_IDENTITY_SIGMA) {
			return false;
		}

		// 화면 경계 상자. (네 귀퉁이를 옮겨 화소 경계로 넓히고 화면으로 자른다)
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;
		let minimumX = System.Infinity;
		let minimumY = System.Infinity;
		let maximumX = -System.Infinity;
		let maximumY = -System.Infinity;
		for (let cornerIndex = 0; cornerIndex < 4; ++cornerIndex) {
			const cornerX = cornerIndex === 0 || cornerIndex === 3 ? leftX : rightX;
			const cornerY = cornerIndex < 2 ? topY : bottomY;
			const deviceX = matrixA * cornerX + matrixC * cornerY + matrixE;
			const deviceY = matrixB * cornerX + matrixD * cornerY + matrixF;
			minimumX = System.Math.min(minimumX, deviceX);
			minimumY = System.Math.min(minimumY, deviceY);
			maximumX = System.Math.max(maximumX, deviceX);
			maximumY = System.Math.max(maximumY, deviceY);
		}
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		const regionLeftX = System.Math.max(0, System.Math.floor(minimumX));
		const regionTopY = System.Math.max(0, System.Math.floor(minimumY));
		const regionRightX = System.Math.min(viewportWidth, System.Math.ceil(maximumX));
		const regionBottomY = System.Math.min(viewportHeight, System.Math.ceil(maximumY));
		if (!(regionRightX > regionLeftX && regionBottomY > regionTopY)) {
			return false;
		}
		const backdropRect = this.#backdropRect;
		backdropRect.x = regionLeftX;
		backdropRect.y = viewportHeight - regionBottomY;
		backdropRect.width = regionRightX - regionLeftX;
		backdropRect.height = regionBottomY - regionTopY;

		// 둥근 판은 화면 화소에서 그리는 좌표로 되돌리는 역행렬이 있어야 덮임을 잰다. (넓이 없는 변환이면 그리지 않는다)
		const determinant = matrixA * matrixD - matrixB * matrixC;
		const isRoundMasked = roundSize > 0;
		if (isRoundMasked && !(System.Math.abs(determinant) > 0 && System.Number.isFinite(determinant))) {
			return false;
		}
		const maskShapeList = this.#backdropBlurMaskShapeList;
		if (isRoundMasked) {
			// 영역 텍셀 p(아래 줄이 0)의 화면 자리는 (영역 왼쪽 + p.x, 영역 아래 - p.y), 그리는 좌표는 역행렬로 되돌린 것이다.
			const inverseA = matrixD / determinant;
			const inverseB = -matrixB / determinant;
			const inverseC = -matrixC / determinant;
			const inverseD = matrixA / determinant;
			const offsetX = regionLeftX - matrixE;
			const offsetY = regionBottomY - matrixF;
			maskShapeList[0] = inverseA;
			maskShapeList[1] = -inverseC;
			maskShapeList[2] = inverseB;
			maskShapeList[3] = -inverseD;
			maskShapeList[4] = inverseA * offsetX + inverseC * offsetY;
			maskShapeList[5] = inverseB * offsetX + inverseD * offsetY;
			const halfWidth = (rightX - leftX) / 2;
			const halfHeight = (bottomY - topY) / 2;
			maskShapeList[6] = leftX + halfWidth;
			maskShapeList[7] = topY + halfHeight;
			maskShapeList[8] = halfWidth;
			maskShapeList[9] = halfHeight;
			maskShapeList[10] = System.Math.min(roundSize, halfWidth, halfHeight);
			this.#backdropBlurMaskValueList.set(maskShapeList);
		}

		// 떠 와서 흐린다. (묶어 둔 것이 영역에 닿으면 먼저 그리고, 닿지 않으면 남겨 둔다)
		this.breakGeometryRecord();
		const resultSlot = this.prepareBackdropBlurBatch(regionLeftX, regionTopY, regionRightX, regionBottomY);
		this.beginGpuScope("backdropBlur");
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const framebuffer = this.getCurrentFramebuffer();
		this.copyBackdrop(framebuffer, backdropRect);
		const backdropTarget = this.ensureBackdropTarget(framebuffer);
		const internalFormat = this.#framebufferFormatTable.get(framebuffer);
		let isFloatTarget = internalFormat === webGL2RenderingContext.RGBA16F || internalFormat === webGL2RenderingContext.RGBA32F;
		if (isFloatTarget && webGL2RenderingContext.getExtension("EXT_color_buffer_float") === null) {
			isFloatTarget = false;
		}
		// RGBA32F 칸은 OES_texture_float_linear 가 있어야 쌍선형으로 읽는다.
		const isSourceFilterable = internalFormat !== webGL2RenderingContext.RGBA32F || webGL2RenderingContext.getExtension("OES_texture_float_linear") !== null;
		const backdropBlurRenderer = this.ensureBackdropBlurRenderer();
		// 섞기 모드 다섯이면 둥근 판을 떠 온 바탕과 섞는다. (가리기 대신)
		const coverageBlendModeIndex = isRoundMasked ? (BACKDROP_BLUR_COVERAGE_BLEND_MODE_INDEX_TABLE.get(this.#blendMode) ?? 0) : 0;
		let blurredTarget = backdropBlurRenderer.blur(backdropTarget, backdropRect, sigmaX, sigmaY, this.#backdropBlurResolutionScale, isFloatTarget, isSourceFilterable, resultSlot, isRoundMasked && coverageBlendModeIndex === 0 ? this.#backdropBlurMaskValueList : null);
		if (coverageBlendModeIndex > 0) {
			const tintValueList = this.#backdropBlurTintValueList;
			const imageTintColor = this.#imageTintColor;
			tintValueList[0] = imageTintColor ? imageTintColor.red : 0;
			tintValueList[1] = imageTintColor ? imageTintColor.green : 0;
			tintValueList[2] = imageTintColor ? imageTintColor.blue : 0;
			tintValueList[3] = imageTintColor ? imageTintColor.alpha : 0;
			blurredTarget = backdropBlurRenderer.blendRoundRect(blurredTarget, backdropTarget, backdropRect, this.#backdropBlurMaskValueList, coverageBlendModeIndex, tintValueList, this.#globalAlpha, isFloatTarget, isSourceFilterable, resultSlot);
		}
		this.#drawCallCount += backdropBlurRenderer.getLastPassCount();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		this.restoreRenderState();
		this.endGpuScope();

		// 흐린 칸을 깐다. (텍스처 좌표는 정점의 화면 자리를 영역에 댄 것, 아래 줄이 0)
		const whiteColor = this.getWhiteColor();
		let offset = 0;
		if (isRoundMasked) {
			// 덮임이 0 보다 큰 화소만 화소 경계의 사각형으로 깐다. (영역 줄마다 구간을 찾고, 구간이 같은 줄은 사각형 하나로 잇는다)
			// 화소 경계의 사각형은 멀티샘플 표본을 모두 덮거나 하나도 덮지 않는다. 정점 배열이 차면 그때까지 깐 것을 넘기고 이어 쓴다.
			// 바탕과 섞은 칸이면 copy 섞기로, 틴트와 전역 투명도 없이 깔고 되돌린다. (섞기 모드가 바뀌면 묶음을 그리므로 앞뒤로 한 번씩 그린다)
			const blendMode = this.#blendMode;
			const globalAlpha = this.#globalAlpha;
			const imageTintColor = this.#imageTintColor;
			if (coverageBlendModeIndex > 0) {
				this.setBlendMode("copy");
				this.#globalAlpha = 1.0;
				this.#imageTintColor = null;
			}
			const regionWidth = backdropRect.width;
			const regionHeight = backdropRect.height;
			const spanList = this.#backdropBlurSpanList;
			// 축에 맞는 판은 둥근 모서리 사이 줄(그리는 좌표의 세로 자리가 모서리 원 가운데 사이인 줄)의 구간이 모두 같아 한 번만 잰다.
			const isAxisAligned = maskShapeList[1] === 0 && maskShapeList[2] === 0;
			const innerHalfHeight = maskShapeList[9] - maskShapeList[10];
			let isInnerSpanMeasured = false;
			let innerFirstColumn = 0;
			let innerEndColumn = 0;
			let runStartRow = 0;
			let runFirstColumn = 0;
			let runEndColumn = 0;
			for (let rowIndex = 0; rowIndex <= regionHeight; ++rowIndex) {
				let firstColumn = 0;
				let endColumn = 0;
				if (rowIndex < regionHeight) {
					const pixelY = regionHeight - rowIndex - 0.5;
					const isInnerRow = isAxisAligned && System.Math.abs(maskShapeList[3] * pixelY + maskShapeList[5] - maskShapeList[7]) < innerHalfHeight;
					if (isInnerRow && isInnerSpanMeasured) {
						firstColumn = innerFirstColumn;
						endColumn = innerEndColumn;
					}
					else {
						findRoundRectCoveredSpan(maskShapeList, regionWidth, pixelY, spanList);
						firstColumn = spanList[0];
						endColumn = spanList[1];
						if (isInnerRow) {
							isInnerSpanMeasured = true;
							innerFirstColumn = firstColumn;
							innerEndColumn = endColumn;
						}
					}
				}
				if (rowIndex === regionHeight || firstColumn !== runFirstColumn || endColumn !== runEndColumn) {
					if (runEndColumn > runFirstColumn) {
						if (offset + 6 * FLOATS_PER_VERTEX > VERTEX_CAPACITY * FLOATS_PER_VERTEX) {
							this.drawVertices(offset / FLOATS_PER_VERTEX, blurredTarget.texture, whiteColor);
							offset = 0;
						}
						offset = this.writeBackdropBlurDeviceQuad(offset, regionLeftX + runFirstColumn, regionTopY + runStartRow, regionLeftX + runEndColumn, regionTopY + rowIndex, backdropRect);
					}
					runStartRow = rowIndex;
					runFirstColumn = firstColumn;
					runEndColumn = endColumn;
				}
			}
			this.drawVertices(offset / FLOATS_PER_VERTEX, blurredTarget.texture, whiteColor);
			if (coverageBlendModeIndex > 0) {
				this.#globalAlpha = globalAlpha;
				this.#imageTintColor = imageTintColor;
				this.setBlendMode(blendMode);
			}
		}
		else {
			// writeQuad 와 같은 차례.
			offset = this.writeBackdropBlurVertex(offset, leftX, topY, backdropRect);
			offset = this.writeBackdropBlurVertex(offset, rightX, topY, backdropRect);
			offset = this.writeBackdropBlurVertex(offset, leftX, bottomY, backdropRect);
			offset = this.writeBackdropBlurVertex(offset, leftX, bottomY, backdropRect);
			offset = this.writeBackdropBlurVertex(offset, rightX, topY, backdropRect);
			offset = this.writeBackdropBlurVertex(offset, rightX, bottomY, backdropRect);
			this.drawVertices(offset / FLOATS_PER_VERTEX, blurredTarget.texture, whiteColor);
		}
		this.#backdropBlurResultGeneration = this.#batchGeneration;
		this.#backdropBlurResultCount = resultSlot + 1;
		return true;
	}

	//==============================================================================
	// UI 뒤 흐림 앞의 묶음 정리. (떠 올 영역에 닿는 것이 묶음에 쌓여 있으면 먼저 그리고, 이번 흐림 결과를 담을 칸 번호를 돌려준다)
	// - 묶음에 쌓인 것이 영역에 닿지 않으면 그리지 않고 남겨 둔다. 영역의 화면 화소는 이미 그려진 그대로라 떠 온 값이 같다.
	//   그러면 이어지는 여러 흐림이 화면 그리기를 사이사이 끊지 않고, 흐림 패스를 몰아 돌린 뒤 남은 묶음과 흐린 판을 한 번에 그린다.
	//   (타일 기반 GPU 는 그리던 화면을 끊고 다른 칸에 그렸다 돌아올 때마다 화면을 메모리에 내렸다 다시 올린다, 맥 크롬 판 셋에서 0.1 ms 쯤 줄어듦을 잼)
	// - 남겨 둔 묶음이 앞 흐림의 결과 칸을 읽으므로 결과 칸 번호를 늘려 다른 칸에 담는다. 남긴 결과가 한도에 이르면 묶음을 먼저 그린다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } leftX 영역 왼쪽. (화면 화소, 위 줄이 0)
	 * @param { number } topY 영역 위쪽.
	 * @param { number } rightX 영역 오른쪽.
	 * @param { number } bottomY 영역 아래쪽.
	 * @returns { number } 결과 칸 번호.
	 */
	prepareBackdropBlurBatch(leftX, topY, rightX, bottomY) {
		let pendingResultCount = 0;
		if (this.#batchVertexCount > 0 && this.#backdropBlurResultGeneration === this.#batchGeneration) {
			pendingResultCount = this.#backdropBlurResultCount;
		}
		if (pendingResultCount >= BACKDROP_BLUR_PENDING_RESULT_LIMIT || this.isBatchOverlappingRect(leftX, topY, rightX, bottomY)) {
			this.flushBatch();
			pendingResultCount = 0;
		}
		return pendingResultCount;
	}

	//==============================================================================
	// 묶음에 쌓인 삼각형이 사각형에 닿는지. (삼각형마다 경계 상자로 본다, 기하 캐시에서 미뤄 둔 조각은 그 정점을 본다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } leftX 사각형 왼쪽. (화면 화소, 위 줄이 0)
	 * @param { number } topY 사각형 위쪽.
	 * @param { number } rightX 사각형 오른쪽.
	 * @param { number } bottomY 사각형 아래쪽.
	 * @returns { boolean } 닿는 삼각형이 있으면 참.
	 */
	isBatchOverlappingRect(leftX, topY, rightX, bottomY) {
		const batchVertexCount = this.#batchVertexCount;
		if (batchVertexCount <= 0) {
			return false;
		}
		const batchVertexData = this.#batchVertexData;
		const retainedFlush = this.#batchRetainedFlush;
		if (retainedFlush === null || this.#batchDeferredSegmentCount === 0) {
			return isVertexDataOverlappingRect(batchVertexData, 0, batchVertexCount, leftX, topY, rightX, bottomY);
		}
		let vertexOffset = 0;
		for (let segmentIndex = 0; segmentIndex < this.#batchSegmentCount; ++segmentIndex) {
			const vertexCount = retainedFlush.countList[segmentIndex];
			const subAppend = retainedFlush.segmentList[segmentIndex];
			let isOverlapping = false;
			if (subAppend !== null && retainedFlush.deferredList[segmentIndex]) {
				isOverlapping = isVertexDataOverlappingRect(subAppend.worldVertexData, 0, vertexCount, leftX, topY, rightX, bottomY);
			}
			else {
				isOverlapping = isVertexDataOverlappingRect(batchVertexData, vertexOffset, vertexCount, leftX, topY, rightX, bottomY);
			}
			if (isOverlapping) {
				return true;
			}
			vertexOffset += vertexCount;
		}
		// 조각이 정점 수를 다 덮지 못했으면 남은 정점은 묶음 배열에 있다.
		if (vertexOffset < batchVertexCount) {
			return isVertexDataOverlappingRect(batchVertexData, vertexOffset, batchVertexCount - vertexOffset, leftX, topY, rightX, bottomY);
		}
		return false;
	}

	//==============================================================================
	// UI 뒤 흐림을 깔 정점 하나 적기. (자리는 지금 변환 좌표, 텍스처 좌표는 그 자리의 화면 화소를 떠 온 영역에 댄 것)
	//==============================================================================
	/**
	 * @private
	 * @param { number } offset 적기 시작할 자리. (플로트 단위)
	 * @param { number } positionX 자리 x.
	 * @param { number } positionY 자리 y.
	 * @param { object } backdropRect 떠 온 영역. ({ x, y, width, height } GL 픽셀, 왼쪽 아래 원점)
	 * @returns { number } 적은 뒤의 자리.
	 */
	writeBackdropBlurVertex(offset, positionX, positionY, backdropRect) {
		const vertexData = this.getVertexData();
		const transformMatrix = this.#transformMatrix;
		const deviceX = transformMatrix.a * positionX + transformMatrix.c * positionY + transformMatrix.e;
		const deviceY = transformMatrix.b * positionX + transformMatrix.d * positionY + transformMatrix.f;
		const regionBottomY = this.#appliedViewportHeight - backdropRect.y;
		vertexData[offset++] = positionX;
		vertexData[offset++] = positionY;
		vertexData[offset++] = (deviceX - backdropRect.x) / backdropRect.width;
		vertexData[offset++] = (regionBottomY - deviceY) / backdropRect.height;
		return offset;
	}

	//==============================================================================
	// UI 뒤 흐림의 화면 사각형 정점 여섯 쓰기. (화면 화소 경계의 사각형을 그리는 좌표로 되돌려 writeQuad 와 같은 차례로 쓴다, 지금 변환은 역행렬이 있어야 한다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } offset 정점 배열에서 쓸 자리. (플로트 단위)
	 * @param { number } leftX 사각형 왼쪽. (화면 화소, 위 줄이 0)
	 * @param { number } topY 사각형 위쪽.
	 * @param { number } rightX 사각형 오른쪽.
	 * @param { number } bottomY 사각형 아래쪽.
	 * @param { object } backdropRect 떠 온 영역. ({ x, y, width, height } 화소, 아래 줄이 0)
	 * @returns { number } 다음에 쓸 자리.
	 */
	writeBackdropBlurDeviceQuad(offset, leftX, topY, rightX, bottomY, backdropRect) {
		const transformMatrix = this.#transformMatrix;
		const determinant = transformMatrix.a * transformMatrix.d - transformMatrix.b * transformMatrix.c;
		const inverseA = transformMatrix.d / determinant;
		const inverseB = -transformMatrix.b / determinant;
		const inverseC = -transformMatrix.c / determinant;
		const inverseD = transformMatrix.a / determinant;
		const leftOffsetX = leftX - transformMatrix.e;
		const rightOffsetX = rightX - transformMatrix.e;
		const topOffsetY = topY - transformMatrix.f;
		const bottomOffsetY = bottomY - transformMatrix.f;
		const topLeftX = inverseA * leftOffsetX + inverseC * topOffsetY;
		const topLeftY = inverseB * leftOffsetX + inverseD * topOffsetY;
		const topRightX = inverseA * rightOffsetX + inverseC * topOffsetY;
		const topRightY = inverseB * rightOffsetX + inverseD * topOffsetY;
		const bottomLeftX = inverseA * leftOffsetX + inverseC * bottomOffsetY;
		const bottomLeftY = inverseB * leftOffsetX + inverseD * bottomOffsetY;
		const bottomRightX = inverseA * rightOffsetX + inverseC * bottomOffsetY;
		const bottomRightY = inverseB * rightOffsetX + inverseD * bottomOffsetY;
		offset = this.writeBackdropBlurVertex(offset, topLeftX, topLeftY, backdropRect);
		offset = this.writeBackdropBlurVertex(offset, topRightX, topRightY, backdropRect);
		offset = this.writeBackdropBlurVertex(offset, bottomLeftX, bottomLeftY, backdropRect);
		offset = this.writeBackdropBlurVertex(offset, bottomLeftX, bottomLeftY, backdropRect);
		offset = this.writeBackdropBlurVertex(offset, topRightX, topRightY, backdropRect);
		offset = this.writeBackdropBlurVertex(offset, bottomRightX, bottomRightY, backdropRect);
		return offset;
	}

	//==============================================================================
	// UI 뒤 흐림 그리개 반환. (처음 부를 때 짓는다)
	//==============================================================================
	/**
	 * @private
	 * @returns { BackdropBlurRenderer } UI 뒤 흐림 그리개.
	 */
	ensureBackdropBlurRenderer() {
		if (this.#backdropBlurRenderer === null) {
			this.#backdropBlurRenderer = new BackdropBlurRenderer(this.getWebGL2RenderingContext());
		}
		return this.#backdropBlurRenderer;
	}

	//==============================================================================
	// 원 출력.
	// - setFillColor()
	//==============================================================================
	/**
	 * @param { Vector2 } center 가운데.
	 * @param { number } radius 반지름. (0 이하면 그리지 않는다)
	 */
	drawCircle(center, radius) {
		if (radius <= 0) {
			return;
		}

		// 화면상 크기에 비례한 분할 수. (16 ~ 64)
		const maximumScale = this.#transformMatrix.getMaximumScale();
		const segmentCount = Math.clamp(Math.ceil(radius * maximumScale * 0.5), 16, 64);
		const positions = [];
		for (let segmentIndex = 0; segmentIndex < segmentCount; ++segmentIndex) {
			const radian = (Math.PI * 2) * (segmentIndex / segmentCount);
			const positionX = center.x + Math.cos(radian) * radius;
			const positionY = center.y + Math.sin(radian) * radius;
			positions.push(Vector2.create(positionX, positionY));
		}

		const fillColor = this.getFillColor();
		this.drawConvexPolygon(positions, fillColor);
	}

	//==============================================================================
	// 원 외곽선 출력.
	// - setStrokeColor()
	//==============================================================================
	/**
	 * @param { Vector2 } center 가운데.
	 * @param { number } radius 반지름. (0 이하면 그리지 않는다)
	 * @param { number } lineWidth 선 굵기. (기본 1)
	 */
	drawStrokeCircle(center, radius, lineWidth = 1) {
		if (radius <= 0) {
			return;
		}

		// 화면상 크기에 비례한 분할 수. (16 ~ 64)
		const maximumScale = this.#transformMatrix.getMaximumScale();
		const segmentCount = Math.clamp(Math.ceil(radius * maximumScale * 0.5), 16, 64);
		const positions = [];
		for (let segmentIndex = 0; segmentIndex < segmentCount; ++segmentIndex) {
			const radian = (Math.PI * 2) * (segmentIndex / segmentCount);
			const positionX = center.x + Math.cos(radian) * radius;
			const positionY = center.y + Math.sin(radian) * radius;
			positions.push(Vector2.create(positionX, positionY));
		}

		this.drawLineLoop(positions, lineWidth);
	}

	//==============================================================================
	// 고리(띠) 출력. (안쪽 반지름과 바깥 반지름 사이를 startRadian 부터 endRadian 까지 칠한다)
	// - setFillColor()
	// - 각도는 라디안, 0 이 오른쪽이고 화면에서 시계 방향으로 는다. (12 시에서 시작하려면 -PI / 2)
	// - 조각마다 네모 하나를 겹치지 않게 이어 붙여 한 번에 그리므로, 반투명 색이어도 조각의 이음매가 짙어지지 않는다.
	// - 조각 수는 drawCircle 처럼 화면에서의 바깥 반지름을 따라 정하고(한 바퀴 16 ~ 64), 그리는 각도만큼만 쓴다.
	//==============================================================================
	/**
	 * @param { Vector2 } center 가운데.
	 * @param { number } innerRadius 안쪽 반지름.
	 * @param { number } outerRadius 바깥 반지름. (0 이하이거나 안쪽 반지름 이하면 그리지 않는다)
	 * @param { number } startRadian 기본 0.
	 * @param { number } endRadian 기본 PI * 2.
	 * @example <caption>12 시부터 시계 방향으로 고리 채우기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const center = Vector2.create(320, 180);
	 * 		const progress = 0.7;
	 * 		const startRadian = -Math.PI / 2;
	 * 		graphic.setFillColor("#44dd88");
	 * 		graphic.drawRing(center, 50, 70, startRadian, startRadian + Math.PI * 2 * progress);
	 * 		graphic.setStrokeColor("#ffffff");
	 * 		graphic.drawArc(center, 90, startRadian, startRadian + Math.PI, 3);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawRing(center, innerRadius, outerRadius, startRadian = 0, endRadian = Math.PI * 2) {
		const fillColor = this.getFillColor();
		this.drawRingWithColor(center.x, center.y, innerRadius, outerRadius, startRadian, endRadian, fillColor);
	}

	//==============================================================================
	// 호 출력. (반지름을 따라 lineWidth 두께의 선으로 startRadian 부터 endRadian 까지)
	// - setStrokeColor()
	// - 각도와 조각 수는 drawRing 과 같다. 선의 두께 가운데가 반지름에 온다.
	//==============================================================================
	/**
	 * @param { Vector2 } center 가운데.
	 * @param { number } radius 반지름. (선 굵기의 가운데)
	 * @param { number } startRadian 시작 각. (라디안)
	 * @param { number } endRadian 끝 각. (라디안)
	 * @param { number } lineWidth 기본 1.
	 */
	drawArc(center, radius, startRadian, endRadian, lineWidth = 1) {
		const halfWidth = lineWidth * 0.5;
		const strokeColor = this.getStrokeColor();
		this.drawRingWithColor(center.x, center.y, System.Math.max(0, radius - halfWidth), radius + halfWidth, startRadian, endRadian, strokeColor);
	}

	//==============================================================================
	// 고리 출력의 셈. (drawRing, drawArc 가 부른다)
	//==============================================================================
	/**
	 * @param { number } centerX 가운데 X.
	 * @param { number } centerY 가운데 Y.
	 * @param { number } innerRadius 안쪽 반지름.
	 * @param { number } outerRadius 바깥 반지름. (0 이하이거나 안쪽 반지름 이하면 그리지 않는다)
	 * @param { number } startRadian 시작 각. (라디안)
	 * @param { number } endRadian 끝 각. (라디안, 시작 각과 같으면 그리지 않는다, 한 바퀴를 넘으면 한 바퀴로 자른다)
	 * @param { Color } color 칠할 색.
	 */
	drawRingWithColor(centerX, centerY, innerRadius, outerRadius, startRadian, endRadian, color) {
		const spanRadian = endRadian - startRadian;
		if (outerRadius <= 0 || outerRadius <= innerRadius || spanRadian === 0) {
			return;
		}
		const fullRadian = Math.PI * 2;
		const clampedSpanRadian = Math.clamp(spanRadian, -fullRadian, fullRadian);
		const maximumScale = this.#transformMatrix.getMaximumScale();
		const fullSegmentCount = Math.clamp(Math.ceil(outerRadius * maximumScale * 0.5), 16, 64);
		const segmentCount = System.Math.max(1, Math.ceil(fullSegmentCount * System.Math.abs(clampedSpanRadian) / fullRadian));
		const vertexData = this.getVertexData();
		let offset = 0;
		let vertexCount = 0;
		let previousCosine = System.Math.cos(startRadian);
		let previousSine = System.Math.sin(startRadian);
		for (let segmentIndex = 1; segmentIndex <= segmentCount; ++segmentIndex) {
			if ((vertexCount + 6) * FLOATS_PER_VERTEX > vertexData.length) {
				break;
			}
			const radian = startRadian + clampedSpanRadian * (segmentIndex / segmentCount);
			const cosine = System.Math.cos(radian);
			const sine = System.Math.sin(radian);
			const previousInnerX = centerX + previousCosine * innerRadius;
			const previousInnerY = centerY + previousSine * innerRadius;
			const previousOuterX = centerX + previousCosine * outerRadius;
			const previousOuterY = centerY + previousSine * outerRadius;
			const innerX = centerX + cosine * innerRadius;
			const innerY = centerY + sine * innerRadius;
			const outerX = centerX + cosine * outerRadius;
			const outerY = centerY + sine * outerRadius;
			vertexData[offset++] = previousInnerX;
			vertexData[offset++] = previousInnerY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = previousOuterX;
			vertexData[offset++] = previousOuterY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = outerX;
			vertexData[offset++] = outerY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = previousInnerX;
			vertexData[offset++] = previousInnerY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = outerX;
			vertexData[offset++] = outerY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = innerX;
			vertexData[offset++] = innerY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexCount += 6;
			previousCosine = cosine;
			previousSine = sine;
		}
		this.drawVertices(vertexCount, this.getWhiteTexture(), color);
	}

	//==============================================================================
	// 선분 여럿 출력. (위치 배열 하나에 선분마다 x0, y0, x1, y1 넷씩, 한 번에 그린다)
	// - setStrokeColor()
	// - 선분마다 두께만큼 넓힌 네모 하나다. (drawLine 과 달리 이음새를 메우지 않는다, 따로 떨어진 선분 용)
	// - Vector2 배열을 만들지 않고 숫자 배열(Array, Float32Array)을 그대로 읽는다. 길이가 0 인 선분은 건너뛴다.
	// - 정점 버퍼가 차면 거기까지 그리고 이어서 담는다. (묶어 그리기가 켜져 있으면 같은 텍스처라 한 번의 드로우 콜로 이어진다)
	//==============================================================================
	/**
	 * @param { number[] | Float32Array } positionValues 선분마다 x0, y0, x1, y1 넷씩 놓인 숫자 배열. (넷보다 적으면 그리지 않는다)
	 * @param { number } size 기본 1.
	 * @example <caption>격자 선 한 번에 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const positionValues = [];
	 * 		for (let x = 0; x <= 640; x += 40) {
	 * 			positionValues.push(x, 0, x, 360);
	 * 		}
	 * 		for (let y = 0; y <= 360; y += 40) {
	 * 			positionValues.push(0, y, 640, y);
	 * 		}
	 * 		graphic.setStrokeColor("rgba(255, 255, 255, 0.3)");
	 * 		graphic.drawLineSegments(positionValues, 1);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawLineSegments(positionValues, size = 1) {
		if (!positionValues || positionValues.length < 4) {
			return;
		}
		const halfSize = size / 2;
		const strokeColor = this.getStrokeColor();
		const whiteTexture = this.getWhiteTexture();
		const vertexData = this.getVertexData();
		let offset = 0;
		let vertexCount = 0;
		const segmentCount = System.Math.floor(positionValues.length / 4);
		for (let segmentIndex = 0; segmentIndex < segmentCount; ++segmentIndex) {
			const valueIndex = segmentIndex * 4;
			const startX = positionValues[valueIndex];
			const startY = positionValues[valueIndex + 1];
			const endX = positionValues[valueIndex + 2];
			const endY = positionValues[valueIndex + 3];
			const deltaX = endX - startX;
			const deltaY = endY - startY;
			const length = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
			if (!(length > 0)) {
				continue;
			}
			if ((vertexCount + 6) * FLOATS_PER_VERTEX > vertexData.length) {
				this.drawVertices(vertexCount, whiteTexture, strokeColor);
				offset = 0;
				vertexCount = 0;
			}
			const normalX = -deltaY / length * halfSize;
			const normalY = deltaX / length * halfSize;
			vertexData[offset++] = startX + normalX;
			vertexData[offset++] = startY + normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = endX + normalX;
			vertexData[offset++] = endY + normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = startX - normalX;
			vertexData[offset++] = startY - normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = startX - normalX;
			vertexData[offset++] = startY - normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = endX + normalX;
			vertexData[offset++] = endY + normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = endX - normalX;
			vertexData[offset++] = endY - normalY;
			vertexData[offset++] = 0.5;
			vertexData[offset++] = 0.5;
			vertexCount += 6;
		}
		this.drawVertices(vertexCount, whiteTexture, strokeColor);
	}

	//==============================================================================
	// 그림을 미리 GPU 에 올리기. (로딩 때 불러, 처음 그리는 프레임에 풀기와 올리기가 몰리지 않게)
	// - 지금 이미지 스무딩과 밉맵 설정으로 올린다. (그릴 때 설정이 다르면 그때 거르기만 바꾼다)
	// - 이미 올린 그림이면 아무것도 하지 않는다. 아직 읽히지 않은 그림(크기 0)은 올리지 않는다.
	// - 코드로 만든 캔버스처럼 ImageAsset 으로 읽지 않은 그림을 씬의 load 에서 올려 둘 때 쓴다.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas } image 올릴 그림.
	 * @returns { boolean } 텍스처가 있으면 true. (null 이거나 아직 읽히지 않은 그림이면 false)
	 * @example <caption>씬을 불러오는 동안 코드로 만든 그림을 올려 두기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.dotImage = new OffscreenCanvas(32, 32);
	 * 		const context = this.dotImage.getContext("2d");
	 * 		context.fillStyle = "#ff6600";
	 * 		context.fillRect(0, 0, 32, 32);
	 * 		const isPrepared = engine.getGraphic().prepareImage(this.dotImage);
	 * 		console.log(isPrepared);
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.drawImage(this.dotImage, Vector2.create(304, 164), Vector2.create(32, 32));
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	prepareImage(image) {
		if (image === null || image === undefined) {
			return false;
		}
		// 텍스처를 묶기 전에 쌓아 둔 묶음을 먼저 그린다. (묶은 텍스처 기억이 바뀐다)
		this.flushBatch();
		if (this.isDynamicAtlasDrawable() && DynamicAtlas.isAtlasImage(image, this.#dynamicAtlasMaximumImageSize) && this.readDynamicAtlasEntry(image) !== null) {
			return true;
		}
		const imageTextureCache = this.getImageTextureCache();
		const texture = imageTextureCache.getTexture(image, this.isImageSmoothingEnabled(), this.isImageMipmapEnabled());
		return texture !== null;
	}

	//==============================================================================
	// 읽었지만 아직 올리지 않은 그림 올리기. (ImageAsset 이 읽은 그림, 읽은 차례로)
	// - SceneManager 가 씬의 load 가 끝난 뒤(로딩 화면 동안) 프레임마다 나눠 부른다. 씬이 따로 부를 일은 없다.
	// - 시간 한도를 주면 그 시간을 넘긴 뒤에는 멈추고 남은 수를 돌려준다. (한 번에 적어도 하나는 올린다, 유니티의 asyncUploadTimeSlice 와 같다)
	// - 미리 푼 그림(ImageBitmap)은 올린 뒤 닫는다. 미리 풀지 않은 꼴의 그림은 그림 요소를 그대로 올린다.
	//==============================================================================
	/**
	 * @param { number } timeLimitMilliseconds 이번에 쓸 시간 한도. (밀리초, 기본 Infinity 는 모두)
	 * @returns { number } 아직 올리지 않고 남은 그림 수. (0 이면 다 올렸다)
	 * @example <caption>그림을 읽은 뒤 바로 올리기</caption>
	 * import { Engine, EngineConfiguration, Scene, ImageAsset, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.imageAsset = new ImageAsset();
	 * 		await this.imageAsset.load("examples/assets/spritesheet.png");
	 * 		const remainingCount = engine.getGraphic().prepareLoadedImages();
	 * 		console.log(remainingCount);
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.drawImage(this.imageAsset.getImage(), Vector2.create(170, 30), Vector2.create(300, 300));
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	prepareLoadedImages(timeLimitMilliseconds = System.Infinity) {
		// 제 것(이 Graphic 이 불러오던 씬이 읽은 그림)만 올린다. (엔진이 둘이면 남의 그림을 제 컨텍스트에 올리지 않는다)
		const pendingImageList = DecodedImageStore.getPendingImageList(this.getWebGL2RenderingContext());
		const startTime = System.performance.now();
		let imageIndex = 0;
		while (imageIndex < pendingImageList.length) {
			const image = pendingImageList[imageIndex];
			++imageIndex;
			const isPrepared = this.prepareImage(image);
			// 크기가 0 인 그림은 올리지 못하므로 맡긴 것에서 뺀다. (그릴 때 다시 본다)
			if (!isPrepared) {
				DecodedImageStore.release(image);
			}
			if (System.performance.now() - startTime >= timeLimitMilliseconds) {
				break;
			}
		}
		return pendingImageList.length - imageIndex;
	}

	//==============================================================================
	// 이미지 출력.
	// - setFillColor() Not Supported.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage } image 그릴 그림. (null 이나 undefined 면 오류를 던진다)
	 * @param { Vector2 } position 그릴 왼쪽 위.
	 * @param { Vector2 } contentSize 그릴 크기. (음수면 뒤집힌다)
	 */
	drawImage(image, position, contentSize) {
		if (image === null || image === undefined){
			throw new Error("image is null");
		}

		this.drawImageWithSourceAndDestination(image,
			0, 0, image.width, image.height,
			position.x, position.y, contentSize.x, contentSize.y);
	}

	//==============================================================================
	// 이미지의 일부만 출력.
	// - setFillColor() Not Supported.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage } image 그릴 그림. (null 이나 undefined 면 오류를 던진다)
	 * @param { Vector2 } position 그릴 왼쪽 위.
	 * @param { Vector2 } contentSize 그릴 크기. (음수면 뒤집힌다)
	 * @param { Rect } imageRect 그림 안에서 그릴 영역. (픽셀, null 이거나 비었으면 그림 전체)
	 */
	drawImageWithImageRect(image, position, contentSize, imageRect) {
		if (image === null || image === undefined){
			throw new Error("image is null");
		}

		if (imageRect === null || imageRect === undefined || imageRect.isZero()) {
			// 영역이 없으면 사각 영역을 새로 만들지 않고 그림 전체를 바로 그린다.
			this.drawImageWithSourceAndDestination(image,
				0, 0, image.width, image.height,
				position.x, position.y, contentSize.x, contentSize.y);
			return;
		}

		this.drawImageWithSourceAndDestination(image,
			imageRect.position.x, imageRect.position.y, imageRect.size.x, imageRect.size.y,
			position.x, position.y, contentSize.x, contentSize.y);
	}

	//==============================================================================
	// 이미지의 소스 영역을 지정 영역에 출력. (Canvas2D drawImage 9인자 대응)
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage } image 그릴 그림. (아직 불러오지 않아 크기가 0 이면 그리지 않는다)
	 * @param { number } sourceX 그림 안의 왼쪽. (픽셀)
	 * @param { number } sourceY 그림 안의 위. (픽셀)
	 * @param { number } sourceWidth 그림 안의 너비. (픽셀)
	 * @param { number } sourceHeight 그림 안의 높이. (픽셀)
	 * @param { number } destinationX 그릴 왼쪽.
	 * @param { number } destinationY 그릴 위.
	 * @param { number } destinationWidth 그릴 너비. (음수면 뒤집힌다)
	 * @param { number } destinationHeight 그릴 높이. (음수면 뒤집힌다)
	 * @example <caption>그림의 한 조각 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.imageAsset = new ImageAsset();
	 * 		await this.imageAsset.load("examples/assets/spritesheet.png");
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const image = this.imageAsset.image;
	 * 		graphic.drawImageWithSourceAndDestination(image, 200, 0, 200, 200, 220, 80, 200, 200);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawImageWithSourceAndDestination(image, sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight) {
		if (this.#isDynamicAtlasEnabled && this.drawDynamicAtlasImage(image, sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight)) {
			return;
		}
		const imageTextureCache = this.getImageTextureCache();
		const isImageSmoothingEnabled = this.isImageSmoothingEnabled();
		const isImageMipmapEnabled = this.isImageMipmapEnabled();
		const texture = imageTextureCache.getTexture(image, isImageSmoothingEnabled, isImageMipmapEnabled);
		if (!texture) {
			return;
		}

		const imageWidth = image.width;
		const imageHeight = image.height;
		const leftU = sourceX / imageWidth;
		let topV = sourceY / imageHeight;
		const rightU = (sourceX + sourceWidth) / imageWidth;
		let bottomV = (sourceY + sourceHeight) / imageHeight;
		if (image instanceof RenderTargetImage) {
			// 렌더 타깃의 텍스처는 아래 줄이 0 행이다.
			topV = (imageHeight - sourceY) / imageHeight;
			bottomV = (imageHeight - sourceY - sourceHeight) / imageHeight;
		}
		const vertexCountOffset = this.writeQuad(0,
			destinationX, destinationY,
			destinationX + destinationWidth, destinationY + destinationHeight,
			leftU, topV, rightU, bottomV);
		const whiteColor = this.getWhiteColor();
		this.drawVertices(vertexCountOffset / FLOATS_PER_VERTEX, texture, whiteColor);
	}

	//==============================================================================
	// 그림을 실행 중 아틀라스에서 그리기. (모을 수 없는 그림이나 그리기면 아무것도 하지 않고 거짓)
	// - 조각이 그림 안에 있어야 한다. (밖은 가장자리 붙임으로 늘어나는데 아틀라스의 둘레는 몇 화소뿐이다)
	// - 많이 줄여 그리면 멀티샘플 화면의 가장자리 화소가 둘레 밖을 읽으므로 제 텍스처로 그린다. (readAtlasMinimumScale)
	//==============================================================================
	/**
	 * @private
	 * @param { object } image 그릴 그림.
	 * @param { number } sourceX 그림 안의 왼쪽.
	 * @param { number } sourceY 그림 안의 위.
	 * @param { number } sourceWidth 그림 안의 너비.
	 * @param { number } sourceHeight 그림 안의 높이.
	 * @param { number } destinationX 그릴 왼쪽.
	 * @param { number } destinationY 그릴 위.
	 * @param { number } destinationWidth 그릴 너비.
	 * @param { number } destinationHeight 그릴 높이.
	 * @returns { boolean } 그렸으면 참.
	 */
	drawDynamicAtlasImage(image, sourceX, sourceY, sourceWidth, sourceHeight, destinationX, destinationY, destinationWidth, destinationHeight) {
		if (image === null || image === undefined || !this.isDynamicAtlasDrawable() || !DynamicAtlas.isAtlasImage(image, this.#dynamicAtlasMaximumImageSize)) {
			return false;
		}
		const imageWidth = image.width;
		const imageHeight = image.height;
		if (!(sourceX >= 0 && sourceY >= 0 && sourceWidth > 0 && sourceHeight > 0 && sourceX + sourceWidth <= imageWidth && sourceY + sourceHeight <= imageHeight)) {
			return false;
		}
		const transformMatrix = this.#transformMatrix;
		const horizontalScale = System.Math.sqrt(transformMatrix.a * transformMatrix.a + transformMatrix.b * transformMatrix.b) * System.Math.abs(destinationWidth) / sourceWidth;
		const verticalScale = System.Math.sqrt(transformMatrix.c * transformMatrix.c + transformMatrix.d * transformMatrix.d) * System.Math.abs(destinationHeight) / sourceHeight;
		const minimumScale = readAtlasMinimumScale(readAtlasPadding(imageWidth, imageHeight));
		if (!(horizontalScale >= minimumScale && verticalScale >= minimumScale)) {
			return false;
		}
		const atlasEntry = this.readDynamicAtlasEntry(image);
		if (atlasEntry === null) {
			return false;
		}
		const pageSize = this.#dynamicAtlas.getPageSize();
		const vertexCountOffset = this.writeQuad(0,
			destinationX, destinationY,
			destinationX + destinationWidth, destinationY + destinationHeight,
			(atlasEntry.x + sourceX) / pageSize, (atlasEntry.y + sourceY) / pageSize, (atlasEntry.x + sourceX + sourceWidth) / pageSize, (atlasEntry.y + sourceY + sourceHeight) / pageSize);
		this.#dynamicAtlasDrawEntry = atlasEntry;
		this.drawVertices(vertexCountOffset / FLOATS_PER_VERTEX, atlasEntry.texture, this.getWhiteColor());
		this.#dynamicAtlasDrawEntry = null;
		return true;
	}

	//==============================================================================
	// 이미지 나인패치 출력. (그림 전체를 아홉 조각으로)
	// - setFillColor() Not Supported.
	//==============================================================================
	/**
	 * @static
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage } image 그릴 그림.
	 * @param { Vector2 } position 그릴 왼쪽 위. (내림한다)
	 * @param { Vector2 } size 그릴 크기. (올림한다, 경계 두께 합보다 작으면 그 합)
	 * @param { Rect } nineSlice 나인 슬라이스 경계. (position.x 왼쪽, position.y 위, size.x 오른쪽, size.y 아래 두께, 픽셀)
	 */
	drawImageWithNineSlice(image, position, size, nineSlice) {
		this.drawImageWithImageRectAndNineSlice(image, position, size, null, nineSlice);
	}

	//==============================================================================
	// 그림 조각 안에서 이미지 나인패치 출력. (아틀라스의 한 조각을 아홉 조각으로, 유니티 스프라이트 에디터의 테두리와 같은 뜻)
	// - 경계 두께는 조각의 가장자리에서 잰다. 조각이 비었으면 그림 전체다. (drawImageWithNineSlice 와 같음)
	// - setFillColor() Not Supported.
	//==============================================================================
	/**
	 * @static
	 * @param { HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageBitmap | RenderTargetImage } image 그릴 그림.
	 * @param { Vector2 } position 그릴 왼쪽 위. (내림한다)
	 * @param { Vector2 } size 그릴 크기. (올림한다, 경계 두께 합보다 작으면 그 합)
	 * @param { Rect | null } imageRect 그림 안의 조각. (픽셀, 그림 왼쪽 위 기준, null 이거나 비었으면 그림 전체)
	 * @param { Rect } nineSlice 나인 슬라이스 경계. (position.x 왼쪽, position.y 위, size.x 오른쪽, size.y 아래 두께, 조각의 픽셀)
	 * @example <caption>그림의 (200, 0, 200, 200) 조각을 테두리 40 픽셀은 두고 400x120 으로 늘리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.imageAsset = new ImageAsset();
	 * 		await this.imageAsset.load("examples/assets/spritesheet.png");
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const image = this.imageAsset.image;
	 * 		graphic.drawImageWithImageRectAndNineSlice(image, Vector2.create(120, 120), Vector2.create(400, 120), Rect.create(200, 0, 200, 200), Rect.create(40, 40, 40, 40));
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawImageWithImageRectAndNineSlice(image, position, size, imageRect, nineSlice) {
		this.drawImageWithImageRectAndNineSliceScale(image, position, size, imageRect, nineSlice, 1);
	}

	//==============================================================================
	// 테두리 배율을 주어 그림 조각 안에서 이미지 나인패치 출력. (고해상도로 만든 판 그림의 테두리를 화면에서 줄이거나 늘린다)
	// - 테두리의 그릴 두께는 그림에서의 두께에 배율을 곱한 값이다. 배율 1 은 drawImageWithImageRectAndNineSlice 와 같다.
	//   (CSS 의 border-image-width 를 border-image-slice 의 몇 배로 둔 것과 같고, 유니티 Image 의 pixelsPerUnitMultiplier 와는 역수다)
	// - 이웃한 조각은 어떤 배율에서도 같은 경계를 나눠 가져 틈도 겹침도 없다.
	// - setFillColor() Not Supported.
	//==============================================================================
	/**
	 * @param { HTMLImageElement | HTMLCanvasElement } image 그릴 그림.
	 * @param { Vector2 } position 그릴 왼쪽 위. (내림한다)
	 * @param { Vector2 } size 그릴 크기. (올림한다, 배율을 곱한 경계 두께 합보다 작으면 그 합)
	 * @param { Rect | null } imageRect 그림 안의 조각. (픽셀, 그림 왼쪽 위 기준, null 이거나 비었으면 그림 전체)
	 * @param { Rect } nineSlice 나인 슬라이스 경계. (position.x 왼쪽, position.y 위, size.x 오른쪽, size.y 아래 두께, 조각의 픽셀)
	 * @param { number } nineSliceScale 테두리 배율. (1 이면 그림의 픽셀 그대로, 0.5 면 반 두께, 0 이하면 테두리 없이 가운데만 늘려 그린다, 유한한 수가 아니면 1)
	 * @example <caption>그림의 (200, 0, 200, 200) 조각을 테두리 40 픽셀을 20 픽셀로 줄여 400x120 으로 늘리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect, ImageAsset } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		this.imageAsset = new ImageAsset();
	 * 		await this.imageAsset.load("examples/assets/spritesheet.png");
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const image = this.imageAsset.image;
	 * 		graphic.drawImageWithImageRectAndNineSliceScale(image, Vector2.create(120, 120), Vector2.create(400, 120), Rect.create(200, 0, 200, 200), Rect.create(40, 40, 40, 40), 0.5);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	drawImageWithImageRectAndNineSliceScale(image, position, size, imageRect, nineSlice, nineSliceScale) {
		const isWholeImage = imageRect === null || imageRect === undefined || imageRect.isZero();
		const sx = isWholeImage ? 0 : imageRect.position.x;
		const sy = isWholeImage ? 0 : imageRect.position.y;
		const sw = isWholeImage ? image.width : imageRect.size.x;
		const sh = isWholeImage ? image.height : imageRect.size.y;
		const dx = Math.floor(position.x);
		const dy = Math.floor(position.y);
		const left = nineSlice.position.x;
		const top = nineSlice.position.y;
		const right = nineSlice.size.x;
		const bottom = nineSlice.size.y;

		// 테두리의 그릴 두께.
		const borderScale = System.Number.isFinite(nineSliceScale) ? Math.max(nineSliceScale, 0) : 1;
		const drawnLeft = scaleNineSliceThickness(left, borderScale);
		const drawnTop = scaleNineSliceThickness(top, borderScale);
		const drawnRight = scaleNineSliceThickness(right, borderScale);
		const drawnBottom = scaleNineSliceThickness(bottom, borderScale);

		// 최소 사이즈 제한 적용.
		const dw = Math.max(Math.ceil(size.x), drawnLeft + drawnRight);
		const dh = Math.max(Math.ceil(size.y), drawnTop + drawnBottom);

		const hasHorizontal = left > 0 || right > 0;
		const hasVertical = top > 0 || bottom > 0;

		// 이웃한 조각은 같은 경계를 나눠 갖는다. (겹치면 비치는 그림의 이음매가 두 번 칠해진다)
		const sourceXList = hasHorizontal ? [sx, sx + left, sx + sw - right, sx + sw] : [sx, sx + sw];
		const sourceYList = hasVertical ? [sy, sy + top, sy + sh - bottom, sy + sh] : [sy, sy + sh];
		const destinationXList = hasHorizontal ? [dx, dx + drawnLeft, dx + dw - drawnRight, dx + dw] : [dx, dx + dw];
		const destinationYList = hasVertical ? [dy, dy + drawnTop, dy + dh - drawnBottom, dy + dh] : [dy, dy + dh];
		for (let rowIndex = 0; rowIndex < destinationYList.length - 1; ++rowIndex) {
			const sourceHeight = sourceYList[rowIndex + 1] - sourceYList[rowIndex];
			const destinationHeight = destinationYList[rowIndex + 1] - destinationYList[rowIndex];
			for (let columnIndex = 0; columnIndex < destinationXList.length - 1; ++columnIndex) {
				const sourceWidth = sourceXList[columnIndex + 1] - sourceXList[columnIndex];
				const destinationWidth = destinationXList[columnIndex + 1] - destinationXList[columnIndex];
				// 원본의 넓이가 없는 조각도 그릴 넓이가 있으면 그린다. (두께의 합이 그림 크기와 같으면 가운데는 두 테두리가 만나는 자리의 색을 늘려 채운다)
				if (!(destinationWidth > 0 && destinationHeight > 0)) {
					continue;
				}
				this.drawImageWithSourceAndDestination(image, sourceXList[columnIndex], sourceYList[rowIndex], sourceWidth, sourceHeight, destinationXList[columnIndex], destinationYList[rowIndex], destinationWidth, destinationHeight);
			}
		}
	}

	//==============================================================================
	// 폰트 문자열 설정. (Canvas2D font 대응, 예: "16px DOSGothic", 이름 default 는 엔진 기본 글꼴 사슬)
	//==============================================================================
	/**
	 * @param { string } fontString CSS 글꼴 글. (예: "16px DOSGothic", 이름 default 는 엔진 기본 글꼴 사슬 SYSTEM_FONT_STRING, 비었으면 바꾸지 않는다)
	 */
	setFontString(fontString) {
		if (fontString) {
			this.#fontString = fontString;
		}
	}

	//==============================================================================
	// 폰트 문자열 반환.
	//==============================================================================
	/**
	 * @returns { string } CSS 글꼴 글. (처음은 "10px sans-serif")
	 */
	getFontString() {
		return this.#fontString;
	}

	//==============================================================================
	// 텍스트 가로 정렬 설정. ("left" | "center" | "right" | "start" | "end")
	//==============================================================================
	/**
	 * @param { string } textAlign 가로 정렬. (비었으면 바꾸지 않는다)
	 */
	setTextAlign(textAlign) {
		if (textAlign) {
			this.#textAlign = textAlign;
		}
	}

	//==============================================================================
	// 텍스트 가로 정렬 반환.
	//==============================================================================
	/**
	 * @returns { string } 가로 정렬. (처음은 "start")
	 */
	getTextAlign() {
		return this.#textAlign;
	}

	//==============================================================================
	// 텍스트 방향 설정. ("inherit" | "ltr" | "rtl" | "auto", Canvas2D direction 대응)
	// - 문단의 방향이다. 글자 안의 순서(양방향 알고리즘)와 정렬 "start" / "end" 의 왼쪽, 오른쪽이 이것을 따른다.
	// - "inherit" 는 "ltr" 로 본다. (기본, 지금까지와 같다)
	// - "auto" 는 문자열마다 처음 나오는 방향이 강한 글자로 정한다. (HTML 의 dir="auto", 없으면 "ltr") 사용자가 쓴 글(닉네임 등)에 쓴다.
	//==============================================================================
	/**
	 * @param { string } textDirection 글 방향. (비었으면 바꾸지 않는다)
	 */
	setTextDirection(textDirection) {
		if (textDirection) {
			this.#textDirection = textDirection;
		}
	}

	//==============================================================================
	// 텍스트 방향 반환.
	//==============================================================================
	/**
	 * @returns { string } 글 방향. (처음은 "inherit")
	 */
	getTextDirection() {
		return this.#textDirection;
	}

	//==============================================================================
	// 문자열의 실제 방향 계산. ("ltr" 또는 "rtl", "auto" 는 처음 나오는 방향이 강한 글자로)
	//==============================================================================
	/**
	 * @param { string } text 방향을 정할 글. ("auto" 일 때만 본다)
	 * @returns { string } "ltr" 또는 "rtl".
	 */
	resolveTextDirection(text) {
		const textDirection = this.getTextDirection();
		if (textDirection === "rtl") {
			return "rtl";
		}
		if (textDirection !== "auto") {
			return "ltr";
		}
		return detectTextDirection(text);
	}

	//==============================================================================
	// 실제 가로 정렬 계산. ("start" / "end" 를 방향에 따라 "left" / "right" 로)
	//==============================================================================
	/**
	 * @param { string } textAlign 정렬. ("left", "center", "right", "start", "end", 모르는 값은 "left")
	 * @param { string } textDirection "ltr" 또는 "rtl".
	 * @returns { string } "left" | "center" | "right"
	 */
	resolveTextAlign(textAlign, textDirection) {
		if (textAlign === "start") {
			return textDirection === "rtl" ? "right" : "left";
		}
		if (textAlign === "end") {
			return textDirection === "rtl" ? "left" : "right";
		}
		if (textAlign === "center" || textAlign === "right") {
			return textAlign;
		}
		return "left";
	}

	//==============================================================================
	// 텍스트 베이스라인 설정. ("top" | "hanging" | "middle" | "alphabetic" | "ideographic" | "bottom")
	//==============================================================================
	/**
	 * @param { string } textBaseline 세로 기준. (비었으면 바꾸지 않는다)
	 */
	setTextBaseline(textBaseline) {
		if (textBaseline) {
			this.#textBaseline = textBaseline;
		}
	}

	//==============================================================================
	// 텍스트 베이스라인 반환.
	//==============================================================================
	/**
	 * @returns { string } 세로 기준. (처음은 "alphabetic")
	 */
	getTextBaseline() {
		return this.#textBaseline;
	}

	//==============================================================================
	// 문자열 측정. (현재 폰트 기준, Canvas2D measureText 대응)
	//==============================================================================
	/**
	 * @param { string } text 잴 글.
	 * @returns { TextMetrics } 지금 글꼴로 잰 치수. (캐시가 나눠 쓰므로 고치지 않는다)
	 */
	measureText(text) {
		const textStringTextureCache = this.getTextStringTextureCache();
		const fontString = this.getFontString();
		return textStringTextureCache.measureText(fontString, text);
	}

	//==============================================================================
	// 문자열 측정. (주어진 폰트 문자열 기준, 현재 폰트 문자열은 바꾸지 않는다)
	//==============================================================================
	/**
	 * @param { string } fontString 잴 때 쓸 폰트 문자열. (Canvas2D font 꼴)
	 * @param { string } text 잴 글.
	 * @returns { TextMetrics } 그 글꼴로 잰 치수. (캐시가 나눠 쓰므로 고치지 않는다, 지금 변환은 보지 않는다)
	 * @example <caption>지금 글꼴을 바꾸지 않고 큰 글꼴로 재기</caption>
	 * import { Engine, EngineConfiguration } from "./build/vanilla.js";
	 *
	 * const engine = new Engine(new EngineConfiguration());
	 * const graphic = engine.getGraphic();
	 * const metrics = graphic.measureTextWithFontString("32px sans-serif", "Vanilla");
	 * console.log(metrics.width > 0, graphic.getFontString());
	 */
	measureTextWithFontString(fontString, text) {
		const textStringTextureCache = this.getTextStringTextureCache();
		return textStringTextureCache.measureText(fontString, text);
	}

	//==============================================================================
	// 텍스트 베이크 스케일 양자화 단위 설정.
	// - 기본 0.25. 확대 축소가 잦은 글자가 스케일마다 새로 구워지지 않게 묶는다.
	// - 0 이면 양자화하지 않고 실제 스케일 그대로 굽는다. (스케일이 고정된 UI 글자를 늘리지 않고 1:1 로 그릴 때)
	//==============================================================================
	/**
	 * @param { number } textBakeScaleStep 양자화 단위. (음수는 0, 0 이면 양자화하지 않는다)
	 */
	setTextBakeScaleStep(textBakeScaleStep) {
		this.#textBakeScaleStep = Math.max(0, textBakeScaleStep);
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 텍스트 베이크 스케일 양자화 단위 반환.
	//==============================================================================
	/**
	 * @returns { number } 양자화 단위.
	 */
	getTextBakeScaleStep() {
		return this.#textBakeScaleStep;
	}

	//==============================================================================
	// 배율이 움직이는 노드의 텍스트 베이크 스케일 양자화 단위 설정. (기본 0.25)
	// - 양자화 단위(setTextBakeScaleStep)가 0 일 때, 그리는 노드의 변환 배율이 지난 프레임과 다르면(확대 움직임, 팝업, 트윈, 카메라 확대)
	//   이 단위로 묶은 배율로 굽는다. 프레임마다 다른 배율로 새로 굽지 않는다.
	// - 배율이 멈추면(지난 프레임과 같으면) 정확한 배율로 다시 구워 1:1 로 또렷하다.
	// - 0 이면 움직이는 동안에도 묶지 않는다. (지금까지와 같다)
	//==============================================================================
	/**
	 * @param { number } textBakeMotionScaleStep 움직이는 동안의 양자화 단위. (음수는 0, 0 이면 묶지 않는다)
	 */
	setTextBakeMotionScaleStep(textBakeMotionScaleStep) {
		this.#textBakeMotionScaleStep = Math.max(0, textBakeMotionScaleStep);
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 배율이 움직이는 노드의 텍스트 베이크 스케일 양자화 단위 반환.
	//==============================================================================
	/**
	 * @returns { number } 움직이는 동안의 양자화 단위.
	 */
	getTextBakeMotionScaleStep() {
		return this.#textBakeMotionScaleStep;
	}

	//==============================================================================
	// 지금 그리는 노드의 배율이 움직이는 중인지 설정. (drawNode 가 정한다, 노드 밖에서 직접 그릴 때 부르는 쪽이 정할 수 있다)
	//==============================================================================
	/**
	 * @param { boolean } isTextBakeScaleMoving 배율이 움직이는 중인지. (true 일 때만 움직이는 것으로 본다)
	 */
	setTextBakeScaleMoving(isTextBakeScaleMoving) {
		this.#isTextBakeScaleMoving = isTextBakeScaleMoving === true;
	}

	//==============================================================================
	// 지금 그리는 노드의 배율이 움직이는 중인지 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 배율이 움직이는 중이면 참.
	 */
	isTextBakeScaleMoving() {
		return this.#isTextBakeScaleMoving;
	}

	//==============================================================================
	// 노드의 변환 배율이 지난 프레임과 달라 움직이는 중인지 셈하고 기억하기. (drawNode 가 pushTransform 뒤에 부른다)
	// - 양자화 단위가 0 이 아니면 늘 묶어 굽으므로 셈하지 않는다.
	// - 처음 그리는 노드는 움직이지 않는 것으로 본다. (첫 프레임에 두 번 굽지 않게)
	// - 지난 프레임에 그리지 않은 노드(숨겼거나 화면 밖이라 하위 트리를 건너뛴 노드)도 처음 그리는 것처럼 본다. (건너뛴 사이에 배율이 바뀌어도 건너뛰지 않은 때와 같은 화면)
	//==============================================================================
	/**
	 * @param { TransformNode } node 그리는 노드. (지금 배율을 노드에 적어 둔다)
	 * @returns { boolean } 배율이 지난 프레임과 달라 움직이는 중이면 참.
	 */
	readNodeTextBakeScaleMoving(node) {
		if (this.#textBakeScaleStep > 0 || this.#textBakeMotionScaleStep <= 0 || typeof node.getLastDrawnMaximumScale !== "function") {
			return false;
		}
		const maximumScale = this.#transformMatrix.getMaximumScale();
		const lastDrawnMaximumScale = node.getLastDrawnMaximumScale();
		const lastDrawnFrameNumber = (typeof node.getLastDrawnFrameNumber === "function") ? node.getLastDrawnFrameNumber() : this.#drawFrameNumber;
		node.setLastDrawnMaximumScale(maximumScale, this.#drawFrameNumber);
		const isDrawnLastFrame = lastDrawnFrameNumber >= this.#drawFrameNumber - 1;
		return isDrawnLastFrame && lastDrawnMaximumScale > 0 && lastDrawnMaximumScale !== maximumScale;
	}

	//==============================================================================
	// 텍스트 픽셀 스냅 설정.
	// - 켜면 회전 / 기울임이 없는 변환에서 글자 쿼드의 왼쪽 위를 디바이스 픽셀 격자에 맞춘다.
	// - 베이크 스케일이 실제 스케일과 같을 때(setTextBakeScaleStep(0)) 텍셀과 픽셀이 1:1 로 맞아 가장 선명하다.
	//==============================================================================
	/**
	 * @param { boolean } isTextPixelSnapEnabled 글자 쿼드를 디바이스 픽셀 격자에 맞출지.
	 * @example <caption>UI 글자를 1:1 로 또렷하게</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		const graphic = engine.getGraphic();
	 * 		graphic.setTextBakeScaleStep(0);
	 * 		graphic.setTextPixelSnapEnabled(true);
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setFillColor("#ffffff");
	 * 		graphic.setFontString("16px sans-serif");
	 * 		graphic.setTextAlign("left");
	 * 		graphic.setTextBaseline("top");
	 * 		graphic.drawFillText("Score 12345", 20, 20);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setTextPixelSnapEnabled(isTextPixelSnapEnabled) {
		this.#isTextPixelSnapEnabled = isTextPixelSnapEnabled;
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 텍스트 픽셀 스냅 여부 반환.
	//==============================================================================
	/**
	 * @returns { boolean } 텍스트 픽셀 스냅이 켜졌으면 참.
	 */
	isTextPixelSnapEnabled() {
		return this.#isTextPixelSnapEnabled;
	}

	//==============================================================================
	// 글자 안티앨리어싱 켬 / 끔. (러스트 Graphic::set_text_antialias_enabled 와 같다)
	//
	// 끄면 구운 글자의 알파를 문턱값 128 로 0 과 255 로 가르고 텍스처를 NEAREST 로 뽑는다. (도트 글꼴용)
	// 이 Graphic 에만 걸린다. 바꾼 뒤 그리는 글부터 새 꼴이다. (이미 만든 글도 다음 그리기부터, 구운 글은 꼴마다 따로 남아 되돌리면 다시 굽지 않는다, 기본 켬)
	//==============================================================================
	/**
	 * @param { boolean } isTextAntialiasEnabled 켜면 참.
	 * @example <caption>도트 글꼴처럼 또렷한 글자</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	initialize(engine) {
	 * 		engine.getGraphic().setTextAntialiasEnabled(false);
	 * 	}
	 *
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setFillColor("#ffffff");
	 * 		graphic.setFontString("16px sans-serif");
	 * 		graphic.setTextAlign("left");
	 * 		graphic.setTextBaseline("top");
	 * 		graphic.drawFillText("PIXEL 123", 20, 20);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setTextAntialiasEnabled(isTextAntialiasEnabled) {
		const textStringTextureCache = this.getTextStringTextureCache();
		const isEnabled = isTextAntialiasEnabled !== false;
		if (textStringTextureCache.isTextAntialiasOn() === isEnabled) {
			return;
		}
		// 남긴 묶음과 기하 캐시에 든 글은 옛 꼴의 글자 칸을 짚으므로 다시 적게 한다.
		this.breakGeometryRecord();
		this.flushBatch();
		textStringTextureCache.setTextAntialiasEnabled(isEnabled);
		this.#geometryCacheGeneration += 1;
	}

	//==============================================================================
	// 글자 안티앨리어싱이 켜져 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켜졌으면 참.
	 */
	isTextAntialiasEnabled() {
		return this.getTextStringTextureCache().isTextAntialiasOn();
	}

	//==============================================================================
	// 글자를 그리는 방식 설정. (처음은 TextRenderMode.bitmap, 이 뒤에 그리는 글부터 걸린다)
	// - 한 번 distanceField 로 바꿔 두면 방식을 따로 정하지 않은(inherit) 글자 컴포넌트가 모두 거리장으로 그린다. pushState, popState 에 든다.
	// - 거리장은 채움과 바깥선을 다 그린다. 이모지처럼 제 색을 가진 글자는 거리장 방식에서도 그림으로 그린다.
	// - 이때는 거리장을 쓰지 않고 구운 그림으로 그린다: 글자 안티앨리어싱을 끈 때, 셰이더를 바꿔 끼운 때, 글꼴 글의 크기가 px 이 아닌 때.
	//==============================================================================
	/**
	 * @param { string } textRenderMode TextRenderMode 의 값. (inherit 나 모르는 값이면 바꾸지 않는다)
	 * @example <caption>모든 글자를 거리장으로 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Text, TextRenderMode, Vector2, WorldNode } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const graphic = engine.getGraphic();
	 * 		graphic.setTextRenderMode(TextRenderMode.distanceField);
	 * 		const labelNode = new WorldNode();
	 * 		labelNode.setContentSize(Vector2.create(480, 80));
	 * 		labelNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const text = labelNode.addComponent(Text);
	 * 		text.setFontSize(48);
	 * 		text.setText("Sharp at any scale");
	 * 		const root = this.getRoot();
	 * 		root.addChild(labelNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setTextRenderMode(textRenderMode) {
		if (textRenderMode === TextRenderMode.bitmap || textRenderMode === TextRenderMode.distanceField) {
			this.#textRenderMode = textRenderMode;
		}
	}

	//==============================================================================
	// 글자를 그리는 방식 반환.
	//==============================================================================
	/**
	 * @returns { string } TextRenderMode.bitmap 이나 TextRenderMode.distanceField.
	 */
	getTextRenderMode() {
		return this.#textRenderMode;
	}

	//==============================================================================
	// 거리장 글자의 획 굵기 설정. (처음은 0, 이 뒤에 그리는 글부터 걸린다, 유니티 TextMeshPro 의 Face Dilate 자리)
	// - 값은 획 굵기에 더하는 폭을 글자 크기에 대한 비율로 적은 것이다. 0.05 면 글자 크기의 5% 만큼 굵어지고(양옆이 반씩), 음수면 가늘어진다.
	//   비율이라 글자 크기와 화면 배율이 달라도 같은 느낌이다. 보통 굵기와 굵은 글꼴의 차이가 0.05 쯤이다.
	// - 거리장으로 그리는 글자에만 걸린다. TextRenderMode.bitmap 의 글자와 이모지처럼 제 색을 가진 글자는 그대로다.
	// - 글자 사이와 줄바꿈은 바뀌지 않고 획만 바뀐다. 다시 굽지 않으므로 값을 프레임마다 움직여도 된다.
	// - 바깥선(drawStrokeText)도 양옆으로 반씩 굵어진다. 글자 아래에 바깥선을 깐 글자는 바깥선이 글자와 함께 밖으로 나가 보이는 바깥선 폭이 그대로다.
	//   음수로 바깥선 굵기의 반보다 많이 줄이면 글자와 바깥선 사이가 벌어진다.
	// - 거리장이 담는 거리를 넘는 굵기는 한계에서 멈춘다. 굵기(부호 뺀 값)와 부드러움(setTextSoftness)을 더한 값의 한계는 화면에 그려지는 글자 크기가
	//   16 픽셀이면 0.31, 32 픽셀이면 0.16, 64 픽셀이면 0.078, 128 픽셀이면 0.039 다. 0.036 까지는 어느 크기에서나 그대로 걸린다. (24 픽셀은 0.2, 48 픽셀은 0.1, 96 픽셀은 0.05)
	// - pushState, popState 에 든다. 값을 따로 정하지 않은(null) 글자 컴포넌트가 이 값을 따른다.
	//==============================================================================
	/**
	 * @param { number } textWeight 획 굵기에 더하는 폭. (글자 크기에 대한 비율, 유한한 수가 아니면 바꾸지 않는다)
	 * @example <caption>거리장 글자를 조금 굵게 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Text, TextRenderMode, Vector2, WorldNode } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	async load(engine) {
	 * 		await super.load(engine);
	 * 		const graphic = engine.getGraphic();
	 * 		graphic.setTextRenderMode(TextRenderMode.distanceField);
	 * 		graphic.setTextWeight(0.03);
	 * 		const labelNode = new WorldNode();
	 * 		labelNode.setContentSize(Vector2.create(480, 80));
	 * 		labelNode.setLocalPosition(Vector2.create(320, 180));
	 * 		const text = labelNode.addComponent(Text);
	 * 		text.setFontSize(32);
	 * 		text.setText("A little heavier");
	 * 		const root = this.getRoot();
	 * 		root.addChild(labelNode);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setTextWeight(textWeight) {
		if (System.Number.isFinite(textWeight)) {
			this.#textWeight = textWeight;
		}
	}

	//==============================================================================
	// 거리장 글자의 획 굵기 반환.
	//==============================================================================
	/**
	 * @returns { number } 획 굵기에 더하는 폭. (글자 크기에 대한 비율)
	 */
	getTextWeight() {
		return this.#textWeight;
	}

	//==============================================================================
	// 거리장 글자의 가장자리 부드러움 설정. (처음은 0, 이 뒤에 그리는 글부터 걸린다, 유니티 TextMeshPro 의 Softness 자리)
	// - 값은 가장자리가 비쳤다가 차오르는 폭에 더하는 폭을 글자 크기에 대한 비율로 적은 것이다. 0 이면 화면 화소 하나 폭으로 또렷하고,
	//   0.05 면 글자 크기의 5% 만큼 더 넓게 번진다. 가장자리의 가운데(반쯤 비치는 자리)는 움직이지 않아 획 굵기는 그대로다.
	// - 폭이 획 굵기를 넘으면 획의 한가운데도 다 차지 않아 옅어진다.
	// - 거리장으로 그리는 글자에만 걸리고 바깥선(drawStrokeText)에도 걸린다. 다시 굽지 않으므로 값을 프레임마다 움직여도 된다.
	// - 거리장이 담는 거리를 넘는 폭은 한계에서 멈춘다. 굵기를 먼저 걸고 남은 거리까지만 부드러워진다. (한계는 setTextWeight 에 적은 값)
	// - pushState, popState 에 든다. 값을 따로 정하지 않은(null) 글자 컴포넌트가 이 값을 따른다.
	//==============================================================================
	/**
	 * @param { number } textSoftness 가장자리 폭에 더하는 폭. (글자 크기에 대한 비율, 음수는 0 으로, 유한한 수가 아니면 바꾸지 않는다)
	 * @example <caption>부드러운 그림자를 깔고 또렷한 글자를 얹기</caption>
	 * import { Engine, EngineConfiguration, Scene, TextRenderMode, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.pushState();
	 * 		graphic.setTextRenderMode(TextRenderMode.distanceField);
	 * 		graphic.setFontString("bold 40px default");
	 * 		graphic.setTextSoftness(0.08);
	 * 		graphic.setFillColor("#3060c0");
	 * 		graphic.drawFillText("Soft shadow", 63, 183);
	 * 		graphic.setTextSoftness(0);
	 * 		graphic.setFillColor("#ffffff");
	 * 		graphic.drawFillText("Soft shadow", 60, 180);
	 * 		graphic.popState();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	setTextSoftness(textSoftness) {
		if (System.Number.isFinite(textSoftness)) {
			this.#textSoftness = Math.max(textSoftness, 0);
		}
	}

	//==============================================================================
	// 거리장 글자의 가장자리 부드러움 반환.
	//==============================================================================
	/**
	 * @returns { number } 가장자리 폭에 더하는 폭. (글자 크기에 대한 비율)
	 */
	getTextSoftness() {
		return this.#textSoftness;
	}

	//==============================================================================
	// 텍스트 베이크 스케일 계산. (현재 변환 행렬 기반, 양자화 단위는 setTextBakeScaleStep)
	//==============================================================================
	/**
	 * @returns { number } 굽는 배율. (0.25 ~ 8)
	 */
	calculateTextBakeScale(){
		const maximumScale = this.#transformMatrix.getMaximumScale();
		let textBakeScaleStep = this.getTextBakeScaleStep();
		if (textBakeScaleStep <= 0 && this.isTextBakeScaleMoving()) {
			textBakeScaleStep = this.getTextBakeMotionScaleStep();
		}
		const quantizedScale = textBakeScaleStep > 0 ? Math.round(maximumScale / textBakeScaleStep) * textBakeScaleStep : maximumScale;
		return Math.clamp(quantizedScale, 0.25, MAXIMUM_TEXT_BAKE_SCALE);
	}

	//==============================================================================
	// 글 배치 엔트리를 정렬/베이스라인에 맞춰 글리프 쿼드로 출력.
	// - 문자열을 통째로 구웠을 때의 사각형 자리(픽셀 스냅 포함)를 셈하고, 그 안의 글리프 사각형을 아틀라스에서 뽑아 그린다.
	//==============================================================================
	/**
	 * @param { object } entry 글 배치 엔트리. (TextStringTextureCache.getEntry)
	 * @param { number } x 기준 X. (정렬의 기준점)
	 * @param { number } y 기준 Y. (세로 기준의 자리)
	 * @param { Color | null } color - 흰색으로 구운 글자에 곱할 색. (null 이면 흰색 그대로)
	 * @param { string } textDirection - 정렬 "start" / "end" 를 가를 방향. ("ltr" 또는 "rtl", 기본 "ltr")
	 */
	drawTextEntry(entry, x, y, color = null, textDirection = "ltr") {
		// 기하 캐시를 적는 중이면 글 명령 하나로 적는다. (변환만 바뀌면 이 함수를 다시 불러 픽셀 스냅까지 같게 셈한다)
		if (this.#geometryActiveCache !== null && this.#geometryCaptureTarget === null) {
			this.#geometryCaptureTarget = this.beginGeometryTextCommand(entry, x, y, color, textDirection);
			try {
				this.writeTextEntryQuads(entry, x, y, color, textDirection);
			}
			finally {
				this.#geometryCaptureTarget = null;
			}
			return;
		}
		this.writeTextEntryQuads(entry, x, y, color, textDirection);
	}

	//==============================================================================
	// 글 배치 엔트리의 글리프 쿼드를 그리기. (drawTextEntry 의 몸통, 기하 캐시가 변환만 바뀐 글을 다시 그릴 때도 부른다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry
	 * @param { number } x
	 * @param { number } y
	 * @param { Color | null } color
	 * @param { string } textDirection
	 */
	writeTextEntryQuads(entry, x, y, color, textDirection) {
		// 가로 정렬 오프셋.
		const textAlign = this.resolveTextAlign(this.getTextAlign(), textDirection);
		let alignOffset = 0;
		if (textAlign === "center") {
			alignOffset = -entry.advanceWidth / 2;
		}
		else if (textAlign === "right") {
			alignOffset = -entry.advanceWidth;
		}

		// 요청 베이스라인 → 알파벳 베이스라인 오프셋.
		const textBaseline = this.getTextBaseline();
		let baselineOffset = 0;
		if (textBaseline === "top") {
			baselineOffset = entry.fontAscent;
		}
		else if (textBaseline === "hanging") {
			baselineOffset = entry.fontAscent * 0.8;
		}
		else if (textBaseline === "middle") {
			baselineOffset = (entry.fontAscent - entry.fontDescent) / 2;
		}
		else if (textBaseline === "ideographic" || textBaseline === "bottom") {
			baselineOffset = -entry.fontDescent;
		}

		let quadX = x + alignOffset - entry.penOffsetX;
		let quadY = y + baselineOffset - entry.baselineOffsetY;

		// 픽셀 스냅. (회전 / 기울임이 없을 때만, 쿼드의 왼쪽 위를 디바이스 픽셀에 맞춘다)
		const isTextPixelSnapEnabled = this.isTextPixelSnapEnabled();
		const transformMatrix = this.#transformMatrix;
		if (isTextPixelSnapEnabled && transformMatrix.b === 0 && transformMatrix.c === 0 && transformMatrix.a > 0 && transformMatrix.d > 0) {
			const devicePoint = transformMatrix.transformPoint(quadX, quadY);
			quadX += (Math.round(devicePoint.x) - devicePoint.x) / transformMatrix.a;
			quadY += (Math.round(devicePoint.y) - devicePoint.y) / transformMatrix.d;
		}

		// 글리프 사각형을 문자열 사각형 자리에 놓아 그린다. (같은 아틀라스 장의 글리프는 한 번에 넘겨 묶음에 들어간다)
		const drawColor = color ? color : this.getWhiteColor();
		if (entry.glyphDistanceRanges !== null) {
			this.writeDistanceFieldTextQuads(entry, quadX, quadY, drawColor);
			return;
		}
		const glyphTextures = entry.glyphTextures;
		const glyphRects = entry.glyphRects;
		const maximumFloatCount = VERTEX_CAPACITY * FLOATS_PER_VERTEX - 6 * FLOATS_PER_VERTEX;
		let floatCount = 0;
		let runTexture = null;
		for (let glyphIndex = 0; glyphIndex < glyphTextures.length; ++glyphIndex) {
			const texture = glyphTextures[glyphIndex];
			if (floatCount > 0 && (texture !== runTexture || floatCount > maximumFloatCount)) {
				this.drawVertices(floatCount / FLOATS_PER_VERTEX, runTexture, drawColor);
				floatCount = 0;
			}
			runTexture = texture;
			const rectOffset = glyphIndex * 8;
			floatCount = this.writeQuad(floatCount,
				quadX + glyphRects[rectOffset], quadY + glyphRects[rectOffset + 1],
				quadX + glyphRects[rectOffset + 2], quadY + glyphRects[rectOffset + 3],
				glyphRects[rectOffset + 4], glyphRects[rectOffset + 5], glyphRects[rectOffset + 6], glyphRects[rectOffset + 7]);
		}
		if (floatCount > 0) {
			this.drawVertices(floatCount / FLOATS_PER_VERTEX, runTexture, drawColor);
		}
	}

	//==============================================================================
	// 거리장 글 엔트리의 글리프 쿼드를 그리기. (writeTextEntryQuads 가 자리를 셈한 뒤 부른다)
	// - 거리장 장의 글리프는 틴트 자리에 거리장이 담는 거리와 굵기, 부드러움을 걸고, 원래 틴트는 글자 색에 미리 셈해 그린다. (흰 글자에 틴트를 섞은 것과 같은 식)
	// - 굵기와 부드러움은 정점에 싣는 값이라 글자마다 달라도 한 묶음으로 나가고, 바뀌어도 다시 굽지 않는다. 굵기는 획의 양옆이 반씩 나눠 가진다.
	// - 제 색을 가진 글리프(담는 거리가 0)는 그림과 같은 길로 그린다.
	//==============================================================================
	/**
	 * @private
	 * @param { object } entry
	 * @param { number } quadX
	 * @param { number } quadY
	 * @param { Color } drawColor
	 */
	writeDistanceFieldTextQuads(entry, quadX, quadY, drawColor) {
		const imageTintColor = this.#imageTintColor;
		const distanceFieldTintColor = this.#distanceFieldTintColor;
		const distanceFieldColor = this.#distanceFieldColor;
		const tintAlpha = imageTintColor ? imageTintColor.alpha : 0;
		distanceFieldColor.red = drawColor.red * (imageTintColor ? 1 + (imageTintColor.red - 1) * tintAlpha : 1);
		distanceFieldColor.green = drawColor.green * (imageTintColor ? 1 + (imageTintColor.green - 1) * tintAlpha : 1);
		distanceFieldColor.blue = drawColor.blue * (imageTintColor ? 1 + (imageTintColor.blue - 1) * tintAlpha : 1);
		distanceFieldColor.alpha = drawColor.alpha;
		distanceFieldTintColor.blue = this.#textWeight * 0.5 * entry.fontDistanceRange;
		distanceFieldTintColor.alpha = DISTANCE_FIELD_TINT_ALPHA - this.#textSoftness * entry.fontDistanceRange;

		const glyphTextures = entry.glyphTextures;
		const glyphRects = entry.glyphRects;
		const glyphDistanceRanges = entry.glyphDistanceRanges;
		const maximumFloatCount = VERTEX_CAPACITY * FLOATS_PER_VERTEX - 6 * FLOATS_PER_VERTEX;
		try {
			let glyphIndex = 0;
			while (glyphIndex < glyphTextures.length) {
				// 같은 장의 글리프를 한 번에 넘긴다. (장이 같으면 담는 거리도 같다)
				const texture = glyphTextures[glyphIndex];
				const rangeX = glyphDistanceRanges[glyphIndex * 2];
				const rangeY = glyphDistanceRanges[glyphIndex * 2 + 1];
				let floatCount = 0;
				while (glyphIndex < glyphTextures.length && glyphTextures[glyphIndex] === texture && floatCount <= maximumFloatCount) {
					const rectOffset = glyphIndex * 8;
					floatCount = this.writeQuad(floatCount,
						quadX + glyphRects[rectOffset], quadY + glyphRects[rectOffset + 1],
						quadX + glyphRects[rectOffset + 2], quadY + glyphRects[rectOffset + 3],
						glyphRects[rectOffset + 4], glyphRects[rectOffset + 5], glyphRects[rectOffset + 6], glyphRects[rectOffset + 7]);
					glyphIndex += 1;
				}
				if (rangeX > 0) {
					distanceFieldTintColor.red = rangeX;
					distanceFieldTintColor.green = rangeY;
					this.#imageTintColor = distanceFieldTintColor;
					this.drawVertices(floatCount / FLOATS_PER_VERTEX, texture, distanceFieldColor);
				}
				else {
					this.#imageTintColor = imageTintColor;
					this.drawVertices(floatCount / FLOATS_PER_VERTEX, texture, drawColor);
				}
			}
		}
		finally {
			this.#imageTintColor = imageTintColor;
		}
	}

	//==============================================================================
	// 지금 글자 그리는 방식으로 글 배치 엔트리 받기. (거리장을 쓸 수 없는 때는 구운 그림으로)
	//==============================================================================
	/**
	 * @private
	 * @param { string } mode "fill" 또는 "stroke".
	 * @param { string } text
	 * @param { number } lineWidth
	 * @param { string } textDirection
	 * @returns { object | null }
	 */
	findTextEntry(mode, text, lineWidth, textDirection) {
		const textStringTextureCache = this.getTextStringTextureCache();
		const fontString = this.getFontString();
		if (this.#textRenderMode === TextRenderMode.distanceField && this.#shaderProgramOverride === null && textStringTextureCache.isTextAntialiasOn()) {
			const distanceFieldScale = textStringTextureCache.calculateDistanceFieldScale(fontString, this.#transformMatrix.getMaximumScale());
			if (distanceFieldScale > 0) {
				return textStringTextureCache.getEntry(mode, text, fontString, "#ffffff", lineWidth, distanceFieldScale, textDirection, true);
			}
		}
		return textStringTextureCache.getEntry(mode, text, fontString, "#ffffff", lineWidth, this.calculateTextBakeScale(), textDirection);
	}

	//==============================================================================
	// 텍스트 채움 출력. (Canvas2D fillText 대응)
	// - setFillColor() / setFontString() / setTextAlign() / setTextBaseline()
	//==============================================================================
	/**
	 * @param { string } text 그릴 글. (비었으면 그리지 않는다)
	 * @param { number } x 기준 X. (정렬의 기준점)
	 * @param { number } y 기준 Y. (세로 기준의 자리)
	 */
	drawFillText(text, x, y) {
		if (!text) {
			return;
		}

		// 글자는 흰색으로 굽고 그릴 때 색을 곱한다. (색이 바뀌어도 다시 굽지 않는다, 틴트 전환 / 색 애니메이션)
		const fillColor = this.getFillColor();
		const textDirection = this.resolveTextDirection(text);
		const entry = this.findTextEntry("fill", text, 0, textDirection);
		if (!entry) {
			return;
		}

		this.drawTextEntry(entry, x, y, fillColor, textDirection);
	}

	//==============================================================================
	// 텍스트 외곽선 출력. (Canvas2D strokeText 대응)
	// - setStrokeColor() / setFontString() / setTextAlign() / setTextBaseline()
	//==============================================================================
	/**
	 * @param { string } text 그릴 글. (비었으면 그리지 않는다)
	 * @param { number } x 기준 X. (정렬의 기준점)
	 * @param { number } y 기준 Y. (세로 기준의 자리)
	 * @param { number } lineWidth 선 굵기. (기본 1)
	 */
	drawStrokeText(text, x, y, lineWidth = 1) {
		if (!text) {
			return;
		}

		const strokeColor = this.getStrokeColor();
		const textDirection = this.resolveTextDirection(text);
		const entry = this.findTextEntry("stroke", text, lineWidth, textDirection);
		if (!entry) {
			return;
		}

		this.drawTextEntry(entry, x, y, strokeColor, textDirection);
	}

	//==============================================================================
	// 노드 출력.
	//==============================================================================
	/**
	 * @param { TransformNode } node 그릴 노드. (null 이거나 꺼져 있으면 그리지 않는다)
	 */
	drawNode(node) {
		if (node === null || node == undefined || !node.isActive()) {
			return;
		}

		// 하위 트리가 보이는 사각형 안에 다 든 조상 아래면 견주지 않고, 그리는 것이 없는 노드만 건너뛴다. (절두체 거르기의 '다 안' 표시)
		// 아니면 부모가 셈해 둔 이 노드의 경계(부모 좌표)가 부모 좌표의 보이는 사각형 밖이면 변환을 걸지 않고 건너뛴다. (스크롤 목록의 많은 줄을 하나씩 들어가지 않는다)
		const isInsideVisible = this.isInsideVisibleBounds();
		let visibility = isInsideVisible ? this.#readInsideNodeVisibility(node, false) : this.#readNodeVisibilityInParent(node);
		if (visibility === NODE_VISIBILITY_OUTSIDE) {
			this.#culledSubtreeCount += 1;
			return;
		}

		// 그리다 예외가 나도 넣은 변환을 꺼내 변환 스택을 맞추고 '다 안' 표시를 되돌린다. (예외는 그대로 위로 간다)
		const previousInsideVisibleClipStateSerial = this.#insideVisibleClipStateSerial;
		const previousInsideVisibleViewportWidth = this.#insideVisibleViewportWidth;
		const previousInsideVisibleViewportHeight = this.#insideVisibleViewportHeight;
		node.pushTransform(this);
		try {
			// 배율이 움직이는 노드의 글은 묶은 배율로 굽는다. (자식은 저마다 다시 정한다, 다 그리면 푼다)
			this.#isTextBakeScaleMoving = this.readNodeTextBakeScaleMoving(node);
			const isForceGizmosVisible = this.isForceGizmosVisible();
			// 하위 트리 그리기 경계가 화면과 자르기 밖이면 이 노드와 자손의 그리기를 통째로 건너뛴다.
			if (visibility === NODE_VISIBILITY_UNKNOWN) {
				visibility = isInsideVisible ? this.#readInsideNodeVisibility(node, true) : this.#readNodeSubtreeVisibility(node, isForceGizmosVisible);
			}
			if (visibility === NODE_VISIBILITY_OUTSIDE) {
				this.#culledSubtreeCount += 1;
			}
			else {
				// 하위 트리가 보이는 사각형 안에 다 들면 이 노드를 그리는 동안 자손은 견주지 않는다. (지금 자르기 상태에서만, 새 자르기 안에서는 다시 견준다)
				if (visibility === NODE_VISIBILITY_INSIDE && !isInsideVisible) {
					this.#insideVisibleClipStateSerial = this.#clipStateSerial;
					this.#insideVisibleViewportWidth = this.#appliedViewportWidth;
					this.#insideVisibleViewportHeight = this.#appliedViewportHeight;
				}
				node.draw(this);
			}
			this.#isTextBakeScaleMoving = false;

			const isGizmoVisible = isForceGizmosVisible || node.isGizmoVisible();
			if (isGizmoVisible) {
				node.drawGizmos(this);
			}
		}
		finally {
			this.#insideVisibleClipStateSerial = previousInsideVisibleClipStateSerial;
			this.#insideVisibleViewportWidth = previousInsideVisibleViewportWidth;
			this.#insideVisibleViewportHeight = previousInsideVisibleViewportHeight;
			this.#isTextBakeScaleMoving = false;
			node.popTransform(this);
		}
	}

	//==============================================================================
	// 출력 영역 제한 시작.
	// - 스텐실 버퍼 기반이라 회전/스케일이 걸린 영역도 정확히 잘린다.
	// - roundSize 를 주면 둥근 사각형으로 잘린다. (Paint 의 roundSize 와 같은 값이면 배경과 정확히 맞는다)
	//==============================================================================
	/**
	 * @param { Rect } rect 자를 사각형. (지금 변환으로 옮기기 전의 로컬 좌표)
	 * @param { number } roundSize 모서리 반지름. (기본 0, 0 이하면 각진 사각형)
	 * @example <caption>둥근 사각형 안으로 잘라 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.beginClipRect(Rect.create(100, 60, 200, 200), 24);
	 * 		graphic.setFillColor("#3399ff");
	 * 		graphic.drawCircle(Vector2.create(300, 160), 120);
	 * 		graphic.endClipRect();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	beginClipRect(rect, roundSize = 0) {
		this.breakGeometryRecord();
		// 상태 저장. (Canvas2D save 대응)
		this.pushState();

		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const previousClipDepth = this.#clipStack.length;

		// 영역과 변환은 복제본을 새로 만들지 않고, 클립 깊이마다 만들어 둔 칸에 값을 적는다.
		let clipEntry = this.#clipEntryPool[previousClipDepth];
		if (clipEntry === undefined) {
			clipEntry = {
				rect: new Rect(),
				roundSize: 0,
				transformMatrix: new TransformMatrix(),
				isShaderClip: false,
				isShaderClipActive: false,
				shaderClipRect: new Float32Array(4),
				shaderClipSlot: 0,
				shaderClipSlotGeneration: -1,
				cullMinimumX: 0,
				cullMinimumY: 0,
				cullMaximumX: 0,
				cullMaximumY: 0,
				previousClipStateSerial: 0,
			};
			this.#clipEntryPool.push(clipEntry);
		}
		clipEntry.rect.position.set(rect.position.x, rect.position.y);
		clipEntry.rect.size.set(rect.size.x, rect.size.y);
		clipEntry.roundSize = roundSize;
		clipEntry.transformMatrix.copyFrom(this.#transformMatrix);

		// 디바이스 픽셀 경계 상자. (네 꼭짓점을 옮긴 것, 거르기와 셰이더 자르기에 쓴다)
		const transformMatrix = this.#transformMatrix;
		const matrixA = transformMatrix.a;
		const matrixB = transformMatrix.b;
		const matrixC = transformMatrix.c;
		const matrixD = transformMatrix.d;
		const leftX = rect.position.x;
		const topY = rect.position.y;
		const rightX = leftX + rect.size.x;
		const bottomY = topY + rect.size.y;
		const leftTopX = matrixA * leftX + matrixC * topY + transformMatrix.e;
		const leftTopY = matrixB * leftX + matrixD * topY + transformMatrix.f;
		const rightTopX = matrixA * rightX + matrixC * topY + transformMatrix.e;
		const rightTopY = matrixB * rightX + matrixD * topY + transformMatrix.f;
		const leftBottomX = matrixA * leftX + matrixC * bottomY + transformMatrix.e;
		const leftBottomY = matrixB * leftX + matrixD * bottomY + transformMatrix.f;
		const rightBottomX = matrixA * rightX + matrixC * bottomY + transformMatrix.e;
		const rightBottomY = matrixB * rightX + matrixD * bottomY + transformMatrix.f;
		const minimumX = System.Math.min(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const maximumX = System.Math.max(leftTopX, rightTopX, leftBottomX, rightBottomX);
		const minimumY = System.Math.min(leftTopY, rightTopY, leftBottomY, rightBottomY);
		const maximumY = System.Math.max(leftTopY, rightTopY, leftBottomY, rightBottomY);
		const parentEntry = previousClipDepth > 0 ? this.#clipStack[previousClipDepth - 1] : null;
		clipEntry.cullMinimumX = parentEntry ? System.Math.max(parentEntry.cullMinimumX, minimumX) : minimumX;
		clipEntry.cullMinimumY = parentEntry ? System.Math.max(parentEntry.cullMinimumY, minimumY) : minimumY;
		clipEntry.cullMaximumX = parentEntry ? System.Math.min(parentEntry.cullMaximumX, maximumX) : maximumX;
		clipEntry.cullMaximumY = parentEntry ? System.Math.min(parentEntry.cullMaximumY, maximumY) : maximumY;

		// 축에 맞는 각진 사각형은 스텐실 대신 셰이더로 자른다. (묶음을 끊지 않는다, 유니티 RectMask2D 와 같은 꼴)
		// 돌아갔거나 둥근 자르기, 화소 가운데 기준과 스텐실 결과가 갈릴 수 있는 경계는 스텐실로 자른다. 바깥 셰이더 자르기는 그 안에서도 그대로 걸린다.
		const isAxisAligned = (matrixB === 0 && matrixC === 0) || (matrixA === 0 && matrixD === 0);
		let isShaderClip = false;
		let shaderMinimumX = minimumX;
		let shaderMinimumY = minimumY;
		let shaderMaximumX = maximumX;
		let shaderMaximumY = maximumY;
		if (roundSize <= 0 && isAxisAligned) {
			if (this.isFramebufferMultisampled()) {
				// 멀티샘플 화면에서 스텐실은 샘플마다 걸려 화소 사이 경계가 반쯤 칠해진다. 경계가 화소 경계에 놓일 때만 화소 가운데 기준과 같다.
				shaderMinimumX = System.Math.round(minimumX);
				shaderMinimumY = System.Math.round(minimumY);
				shaderMaximumX = System.Math.round(maximumX);
				shaderMaximumY = System.Math.round(maximumY);
				isShaderClip = System.Math.abs(shaderMinimumX - minimumX) < CLIP_EDGE_EPSILON && System.Math.abs(shaderMinimumY - minimumY) < CLIP_EDGE_EPSILON && System.Math.abs(shaderMaximumX - maximumX) < CLIP_EDGE_EPSILON && System.Math.abs(shaderMaximumY - maximumY) < CLIP_EDGE_EPSILON;
			}
			else {
				// 샘플이 하나면 스텐실도 화소 가운데로 고른다. 가운데에 딱 걸친 경계(동점 규칙이 기기마다 다를 수 있다)만 스텐실로 둔다.
				isShaderClip = !isClipEdgeOnPixelCenter(minimumX) && !isClipEdgeOnPixelCenter(minimumY) && !isClipEdgeOnPixelCenter(maximumX) && !isClipEdgeOnPixelCenter(maximumY);
			}
		}
		const shaderClipRect = clipEntry.shaderClipRect;
		clipEntry.isShaderClip = isShaderClip;
		if (parentEntry && parentEntry.isShaderClipActive) {
			shaderClipRect.set(parentEntry.shaderClipRect);
			clipEntry.isShaderClipActive = true;
			clipEntry.shaderClipSlot = parentEntry.shaderClipSlot;
			clipEntry.shaderClipSlotGeneration = parentEntry.shaderClipSlotGeneration;
			if (isShaderClip) {
				shaderClipRect[0] = System.Math.max(shaderClipRect[0], shaderMinimumX);
				shaderClipRect[1] = System.Math.max(shaderClipRect[1], shaderMinimumY);
				shaderClipRect[2] = System.Math.min(shaderClipRect[2], shaderMaximumX);
				shaderClipRect[3] = System.Math.min(shaderClipRect[3], shaderMaximumY);
				clipEntry.shaderClipSlotGeneration = -1;
			}
		}
		else {
			shaderClipRect[0] = shaderMinimumX;
			shaderClipRect[1] = shaderMinimumY;
			shaderClipRect[2] = shaderMaximumX;
			shaderClipRect[3] = shaderMaximumY;
			clipEntry.isShaderClipActive = isShaderClip;
			clipEntry.shaderClipSlotGeneration = -1;
		}
		this.#clipStack.push(clipEntry);
		// 새 자르기 상태 번호. (보이는 사각형 안에 다 든 조상 아래라도 이 자르기 안에서는 다시 견준다)
		clipEntry.previousClipStateSerial = this.#clipStateSerial;
		this.#clipStateSerialCounter += 1;
		this.#clipStateSerial = this.#clipStateSerialCounter;
		this.applyShaderClipFromStack();
		if (isShaderClip) {
			return;
		}

		// 클리핑 전에 쌓인 것을 먼저 그린다. (스텐실 상태가 바뀌기 전)
		this.flushBatch();
		this.clearWrittenStencil();
		const previousStencilClipDepth = this.#stencilClipDepth;
		this.#stencilClipDepth += 1;
		if (previousStencilClipDepth === 0) {
			webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
		}

		// 스텐실에 클립 영역 기록. (색상 출력 없이 INCR)
		webGL2RenderingContext.colorMask(false, false, false, false);
		webGL2RenderingContext.stencilFunc(webGL2RenderingContext.ALWAYS, 0, 0xFF);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.INCR);
		this.#isStencilRecording = true;
		if (roundSize > 0) {
			this.drawRoundRect(rect, roundSize);
		}
		else {
			this.drawRect(rect);
		}
		this.flushBatch();
		this.#isStencilRecording = false;
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP);
		webGL2RenderingContext.stencilFunc(webGL2RenderingContext.EQUAL, this.#stencilClipDepth, 0xFF);
	}

	//==============================================================================
	// 자르기가 걸려 있는지 반환. (beginClipRect 나 beginClipRoundRect 와 endClipRect 사이)
	//==============================================================================
	/**
	 * @returns { boolean } 걸린 자르기가 하나라도 있으면 참.
	 */
	isClipped() {
		return this.#clipStack.length > 0;
	}

	//==============================================================================
	// 기본 프레임버퍼가 멀티샘플인지 반환. (컨텍스트 속성 antialias, 처음 한 번 읽어 둔다, 엔진 화면 판이 있으면 지금 화면 판의 표본 수)
	//==============================================================================
	/**
	 * @private
	 * @returns { boolean }
	 */
	isFramebufferMultisampled() {
		if (this.#screenFramebuffer !== null) {
			return this.#screenFramebuffer.getSampleCount() > 1;
		}
		if (this.#framebufferSampleState < 0) {
			const contextAttributes = this.getWebGL2RenderingContext().getContextAttributes();
			this.#framebufferSampleState = contextAttributes && contextAttributes.antialias === false ? 0 : 1;
		}
		return this.#framebufferSampleState === 1;
	}

	//==============================================================================
	// 자르기 칸 맨 위의 셰이더 자르기를 지금 상태로 삼기. (beginClipRect, endClipRect 가 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	applyShaderClipFromStack() {
		const clipStack = this.#clipStack;
		const topEntry = clipStack.length > 0 ? clipStack[clipStack.length - 1] : null;
		if (topEntry === null || !topEntry.isShaderClipActive) {
			this.#isShaderClipActive = false;
			this.#shaderClipSlot = 0;
			return;
		}
		this.#isShaderClipActive = true;
		this.#shaderClipRect.set(topEntry.shaderClipRect);
		this.#shaderClipSlot = topEntry.shaderClipSlot;
		this.#shaderClipSlotGeneration = topEntry.shaderClipSlotGeneration;
	}

	//==============================================================================
	// 묶지 않고 그리는 것에 셰이더 자르기를 가위로 걸기. (셰이더 자르기가 없으면 아무것도 하지 않는다)
	// - 화소 가운데가 [왼쪽, 오른쪽) x [위, 아래) 안인 화소만 남기는 것은 셰이더 자르기와 같다. (가위 칸은 화소 단위라 가운데 기준으로 올림한다)
	// - 그린 뒤 releaseClipScissor 로 푼다. (묶음을 그릴 때와 지우기는 가위를 쓰지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	applyClipScissor() {
		if (!this.#isShaderClipActive) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const shaderClipRect = this.#shaderClipRect;
		const leftX = System.Math.ceil(shaderClipRect[0] - 0.5);
		const topY = System.Math.ceil(shaderClipRect[1] - 0.5);
		const rightX = System.Math.max(leftX, System.Math.ceil(shaderClipRect[2] - 0.5));
		const bottomY = System.Math.max(topY, System.Math.ceil(shaderClipRect[3] - 0.5));
		webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.scissor(leftX, this.#appliedViewportHeight - bottomY, rightX - leftX, bottomY - topY);
		this.#isClipScissorEnabled = true;
	}

	//==============================================================================
	// applyClipScissor 로 건 가위 풀기.
	//==============================================================================
	/**
	 * @private
	 */
	releaseClipScissor() {
		if (!this.#isClipScissorEnabled) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		this.#isClipScissorEnabled = false;
	}

	//==============================================================================
	// 셰이더 자르기를 스텐실에 적거나 지우기. (바깥 WebGL 패스가 스텐실 자르기만 알므로 runExternalPass 가 앞뒤로 부른다)
	// - 걸린 셰이더 자르기 사각형을 저마다 걸 때의 변환으로 INCR(적기) 또는 DECR(지우기) 한다. 적은 동안 스텐실 비교 값은 걸린 자르기 수 모두다.
	//==============================================================================
	/**
	 * @private
	 * @param { boolean } isWriting 적을지. (false 면 지운다)
	 * @returns { number } 적거나 지운 셰이더 자르기 수.
	 */
	writeShaderClipsToStencil(isWriting) {
		const clipStack = this.#clipStack;
		let shaderClipCount = 0;
		for (const clipEntry of clipStack) {
			if (clipEntry.isShaderClip) {
				shaderClipCount += 1;
			}
		}
		if (shaderClipCount === 0) {
			return 0;
		}
		this.flushBatch();
		if (isWriting) {
			this.clearWrittenStencil();
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const isShaderClipActive = this.#isShaderClipActive;
		this.#isShaderClipActive = false;
		this.pushState();
		// 지울 때도 스텐실 테스트와 쓰기 마스크를 다시 건다. (바깥 패스가 끄거나 바꾸고 돌아오면 DECR 이 스텐실에 닿지 않아 뒤의 스텐실 자르기가 깨진다)
		webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
		webGL2RenderingContext.stencilMask(0xFF);
		webGL2RenderingContext.colorMask(false, false, false, false);
		webGL2RenderingContext.stencilFunc(webGL2RenderingContext.ALWAYS, 0, 0xFF);
		const stencilOperation = isWriting ? webGL2RenderingContext.INCR : webGL2RenderingContext.DECR;
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, stencilOperation);
		this.#isStencilRecording = true;
		for (const clipEntry of clipStack) {
			if (clipEntry.isShaderClip) {
				this.#transformMatrix.copyFrom(clipEntry.transformMatrix);
				this.drawRect(clipEntry.rect);
			}
		}
		this.flushBatch();
		this.#isStencilRecording = false;
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP);
		const stencilDepth = isWriting ? clipStack.length : this.#stencilClipDepth;
		if (stencilDepth === 0) {
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
		}
		else {
			webGL2RenderingContext.stencilFunc(webGL2RenderingContext.EQUAL, stencilDepth, 0xFF);
		}
		this.popState();
		this.#isShaderClipActive = isShaderClipActive;
		return shaderClipCount;
	}

	//==============================================================================
	// 투명도 층 시작. (CSS opacity, 어도비 투명도 묶음처럼 endOpacityLayer 까지 그린 것을 따로 칸에 모았다가 지금 전역 알파로 한 번에 얹는다)
	// - 층 안의 그림은 서로 겹친 자리가 비치지 않는다. (노드마다 투명도를 곱해 따로 얹으면 겹친 자리에서 아래 그림이 비친다)
	// - 층 안은 전역 알파 1 에서 시작한다. 층 칸은 화면과 같은 크기의 RGBA8 이고 깊이를 비우고 스텐실을 지금 자르기 깊이로 채워 둬 층 안의 자르기와 3D 패스(clearDepth: false)도 그대로 된다.
	//   바깥 자르기는 얹을 때 걸린다. 층은 겹쳐 열 수 있다. 칸을 지을 수 없으면 층 없이 그대로 그린다.
	// - 노드는 setOpacityLayer 를 켜고 투명도가 1 보다 작으면 그 노드와 자손을 층으로 그린다.
	//==============================================================================
	/**
	 * @example <caption>겹친 두 사각형을 묶어 반투명하게 (겹친 자리에서 아래 사각형이 비치지 않는다)</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.pushState();
	 * 		graphic.setGlobalAlpha(0.5);
	 * 		graphic.beginOpacityLayer();
	 * 		graphic.setFillColor("#ff0000");
	 * 		graphic.drawRect(Rect.create(100, 100, 200, 100));
	 * 		graphic.setFillColor("#0000ff");
	 * 		graphic.drawRect(Rect.create(200, 150, 200, 100));
	 * 		graphic.endOpacityLayer();
	 * 		graphic.popState();
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	beginOpacityLayer() {
		this.breakGeometryRecord();
		this.flushBatch();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
		const globalAlpha = this.#globalAlpha;
		const target = this.acquireOpacityLayerTarget(previousFramebuffer);
		if (target !== null) {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
			webGL2RenderingContext.colorMask(true, true, true, true);
			webGL2RenderingContext.stencilMask(0xFF);
			webGL2RenderingContext.depthMask(true);
			webGL2RenderingContext.clearBufferfv(webGL2RenderingContext.COLOR, 0, TRANSPARENT_CLEAR_VALUE_LIST);
			// 깊이는 1 로, 스텐실은 지금 자르기 깊이로 비운다. (지난 층의 깊이가 남거나 판 끝에 버린 깊이는 정해지지 않은 값이라, 층 안의 clearDepth: false 3D 가 읽으면 가려진다)
			webGL2RenderingContext.clearBufferfi(webGL2RenderingContext.DEPTH_STENCIL, 0, 1.0, this.#stencilClipDepth);
			this.#globalAlpha = 1.0;
		}
		this.#opacityLayerStack.push({ target, previousFramebuffer, globalAlpha });
	}

	//==============================================================================
	// 투명도 층 끝. (beginOpacityLayer 뒤에 그린 것을 앞 프레임버퍼에 층을 열 때의 전역 알파로 얹는다)
	//==============================================================================
	endOpacityLayer() {
		this.breakGeometryRecord();
		const opacityLayer = this.#opacityLayerStack.pop();
		if (opacityLayer === undefined) {
			return;
		}
		this.flushBatch();
		this.#globalAlpha = opacityLayer.globalAlpha;
		const target = opacityLayer.target;
		if (target === null) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, opacityLayer.previousFramebuffer);

		// 층 칸을 단위 행렬, 흰색, 틴트 없이 source-over 로 얹는다. (칸은 화면과 같은 크기라 디바이스 픽셀 그대로 짚는다, 텍스처는 아래가 0 행)
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		const transformMatrix = this.#transformMatrix;
		const imageTintColor = this.#imageTintColor;
		const blendMode = this.#blendMode;
		this.#transformMatrix = this.#identityTransformMatrix;
		this.#imageTintColor = null;
		this.setBlendMode("source-over");
		const vertexCount = this.writeQuad(0, 0, 0, viewportWidth, viewportHeight, 0, 1, 1, 0) / FLOATS_PER_VERTEX;
		this.drawVertices(vertexCount, target.texture, this.getWhiteColor());
		this.flushBatch();
		this.setBlendMode(blendMode);
		this.#transformMatrix = transformMatrix;
		this.#imageTintColor = imageTintColor;
		this.#opacityLayerTargetPool.push(target);
	}

	//==============================================================================
	// 투명도 층 칸 꺼내기. (모아 둔 것에서 화면 크기와 같은 것, 없으면 짓는다. 못 지으면 null)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLFramebuffer | null } framebuffer 다 지은 뒤 다시 묶을 프레임버퍼.
	 * @returns { object | null }
	 */
	acquireOpacityLayerTarget(framebuffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const viewportWidth = this.#appliedViewportWidth;
		const viewportHeight = this.#appliedViewportHeight;
		while (this.#opacityLayerTargetPool.length > 0) {
			const target = this.#opacityLayerTargetPool.pop();
			if (target.width === viewportWidth && target.height === viewportHeight) {
				return target;
			}
			this.destroyOpacityLayerTarget(target);
		}
		const target = this.createOffscreenTarget(framebuffer, webGL2RenderingContext.RGBA8, viewportWidth, viewportHeight);
		const stencilRenderbuffer = webGL2RenderingContext.createRenderbuffer();
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, stencilRenderbuffer);
		webGL2RenderingContext.renderbufferStorage(webGL2RenderingContext.RENDERBUFFER, webGL2RenderingContext.DEPTH24_STENCIL8, viewportWidth, viewportHeight);
		webGL2RenderingContext.bindRenderbuffer(webGL2RenderingContext.RENDERBUFFER, null);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, target.framebuffer);
		webGL2RenderingContext.framebufferRenderbuffer(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.DEPTH_STENCIL_ATTACHMENT, webGL2RenderingContext.RENDERBUFFER, stencilRenderbuffer);
		const status = webGL2RenderingContext.checkFramebufferStatus(webGL2RenderingContext.FRAMEBUFFER);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		const opacityLayerTarget = { texture: target.texture, framebuffer: target.framebuffer, stencilRenderbuffer, width: viewportWidth, height: viewportHeight };
		if (status !== webGL2RenderingContext.FRAMEBUFFER_COMPLETE) {
			console.error("Graphic: opacity layer failed: framebuffer status 0x" + status.toString(16));
			this.destroyOpacityLayerTarget(opacityLayerTarget);
			return null;
		}
		return opacityLayerTarget;
	}

	//==============================================================================
	// 투명도 층 칸 지우기.
	//==============================================================================
	/**
	 * @private
	 * @param { object } target
	 */
	destroyOpacityLayerTarget(target) {
		this.destroyOffscreenTarget(target);
		this.getWebGL2RenderingContext().deleteRenderbuffer(target.stencilRenderbuffer);
	}

	//==============================================================================
	// 출력 영역 제한 종료.
	//==============================================================================
	endClipRect() {
		this.breakGeometryRecord();
		const clipEntry = this.#clipStack.pop();
		if (!clipEntry) {
			return;
		}
		// 걸기 전 자르기 상태로 돌아간다. (그 상태에서 보이는 사각형 안에 다 든 노드는 다시 견주지 않는다)
		this.#clipStateSerial = clipEntry.previousClipStateSerial;

		// 셰이더 자르기는 바깥 자르기로 돌아가기만 한다. (묶음을 끊지 않는다)
		if (clipEntry.isShaderClip) {
			this.applyShaderClipFromStack();
			this.popState();
			return;
		}

		const webGL2RenderingContext = this.getWebGL2RenderingContext();

		// 기록 시점의 변환 행렬로 같은 영역을 DECR 해 스텐실 원복.
		// (begin 과 end 사이에 변환이 바뀌었을 수 있으므로 스냅샷 사용)
		// 칸은 다음 클립이 고쳐 쓰므로 지금 행렬 객체로 삼지 않고 값만 옮겨 적는다. (아래 popState 가 begin 때의 행렬로 되돌린다)
		this.flushBatch();
		this.#transformMatrix.copyFrom(clipEntry.transformMatrix);
		webGL2RenderingContext.colorMask(false, false, false, false);
		webGL2RenderingContext.stencilFunc(webGL2RenderingContext.ALWAYS, 0, 0xFF);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.DECR);
		this.#isStencilRecording = true;
		if (clipEntry.roundSize > 0) {
			this.drawRoundRect(clipEntry.rect, clipEntry.roundSize);
		}
		else {
			this.drawRect(clipEntry.rect);
		}
		this.flushBatch();
		this.#isStencilRecording = false;
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP);

		this.#stencilClipDepth -= 1;
		const stencilClipDepth = this.#stencilClipDepth;
		if (stencilClipDepth === 0) {
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
		}
		else {
			webGL2RenderingContext.stencilFunc(webGL2RenderingContext.EQUAL, stencilClipDepth, 0xFF);
		}
		this.applyShaderClipFromStack();

		// 상태 복원. (Canvas2D restore 대응)
		this.popState();
	}

	//==============================================================================
	// 캔버스 반환.
	//==============================================================================
	/**
	 * @returns { HTMLCanvasElement } 캔버스.
	 */
	getCanvas() {
		return this.#canvas;
	}

	//==============================================================================
	// 3D 색 공간 반환. (ColorSpace, 툰 렌더러와 후처리가 엔진에서 읽는 기본값, 이 묶음의 2D 는 어느 값이든 감마 공간에서 합성한다)
	//==============================================================================
	/**
	 * @returns { string } ColorSpace.gamma 나 ColorSpace.linear.
	 * @example <caption>캔버스로 지은 Graphic 의 색 공간</caption>
	 * import { Graphic, ColorSpace } from "./vanilla.js";
	 * const graphic = new Graphic(document.createElement("canvas"), false, true, ColorSpace.linear);
	 * if (graphic.getColorSpace() !== ColorSpace.linear) {
	 * 	throw new Error("color space is not linear");
	 * }
	 */
	getColorSpace() {
		return this.#colorSpace;
	}

	//==============================================================================
	// WebGL2 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } WebGL2 렌더링 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 지금 그리는 프레임 버퍼 반환. (null 이면 캔버스, GL 에 묻지 않고 기억한 값)
	//==============================================================================
	/**
	 * @returns { WebGLFramebuffer | null } 지금 묶인 그리기 프레임 버퍼. (null 이면 캔버스의 기본 프레임 버퍼)
	 * @example <caption>바깥 패스에서 렌더 타깃을 바꿨다가 되돌리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.runExternalPass((webGL2RenderingContext) => {
	 * 			const previousFramebuffer = graphic.getCurrentFramebuffer();
	 * 			const framebuffer = webGL2RenderingContext.createFramebuffer();
	 * 			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
	 * 			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, previousFramebuffer);
	 * 			webGL2RenderingContext.deleteFramebuffer(framebuffer);
	 * 		}, { clearDepth: false });
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	getCurrentFramebuffer() {
		const framebuffer = this.#webGLStateCache.getDrawFramebuffer();
		if (framebuffer !== null && framebuffer === this.#webGLStateCache.getScreenFramebuffer()) {
			return null;
		}
		return framebuffer;
	}

	//==============================================================================
	// 화면 MSAA 표본 수 걸기. (엔진이 품질 설정 QualityItem.screenMsaaSampleCount 를 바뀔 때마다 이것으로 건다)
	// - engine 길: 다음 프레임 첫머리(beginScreenFrame)에서 화면 판을 그 표본 수로 다시 짓는다. 2 보다 작으면 판 없이 캔버스에 바로 그린다.
	// - canvas 길: 캔버스 antialias 는 만들 때 정해져 지금 실행에는 걸리지 않는다. (isScreenMsaaRestartPending 이 참이 되어 다음 실행부터임을 보인다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } sampleCount 표본 수. (0, 2, 4, 8, 기기가 받는 수로 맞춰 짓는다)
	 */
	setScreenSampleCount(sampleCount) {
		const requestedSampleCount = System.Number.isFinite(sampleCount) ? System.Math.max(0, System.Math.floor(sampleCount)) : 0;
		this.#requestedScreenSampleCount = requestedSampleCount;
		if (this.#screenFramebuffer !== null) {
			this.#screenFramebuffer.setRequestedSampleCount(requestedSampleCount);
		}
	}

	//==============================================================================
	// 화면에 실제로 걸린 MSAA 표본 수 반환.
	// - engine 길: 화면 판의 표본 수. (판이 없으면 0, 첫 프레임 전이면 기기가 받는 수로 맞춘 바라는 값)
	// - canvas 길: 캔버스 기본 프레임 버퍼의 표본 수. (만들 때 정해짐, 크롬은 antialias 면 min(4, MAX_SAMPLES))
	// - 캔버스 컨텍스트 속성 antialias 는 engine 길에서 늘 false 라 화면 MSAA 를 알려면 이것을 읽는다.
	//==============================================================================
	/**
	 * @returns { number } 표본 수. (멀티샘플이 아니면 0)
	 * @example <caption>화면 MSAA 표본 수를 보이고 실행 중 바꾸기</caption>
	 * import { Engine, EngineConfiguration, Scene, QualityItem, ScreenMsaaPath } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setFillColor("#ffffff");
	 * 		graphic.drawFillText("MSAA " + graphic.getScreenSampleCount() + " (" + graphic.getScreenMsaaPath() + ")", 16, 32);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.screenMsaaPath = ScreenMsaaPath.engine;
	 * const engine = new Engine(engineConfiguration);
	 * engine.getQualitySettings().setValue(QualityItem.screenMsaaSampleCount, 2);
	 * engine.run(new MainScene());
	 */
	getScreenSampleCount() {
		const screenFramebuffer = this.#screenFramebuffer;
		if (screenFramebuffer === null) {
			return this.#canvasSampleCount;
		}
		if (screenFramebuffer.getFramebuffer() !== null || this.#isContextLost) {
			return screenFramebuffer.getSampleCount();
		}
		return screenFramebuffer.readLimitedSampleCount();
	}

	//==============================================================================
	// 화면 MSAA 길 반환. (ScreenMsaaPath, 생성 때 정함)
	//==============================================================================
	/**
	 * @returns { string } engine 이나 canvas.
	 */
	getScreenMsaaPath() {
		return this.#screenMsaaPath;
	}

	//==============================================================================
	// 화면 판을 캔버스에 푸는 길 반환. (ScreenMsaaResolvePath, 화면 판이 없으면 none)
	//==============================================================================
	/**
	 * @returns { string } none, direct, twoPass.
	 */
	getScreenMsaaResolvePath() {
		const screenFramebuffer = this.#screenFramebuffer;
		if (screenFramebuffer === null) {
			return ScreenMsaaResolvePath.none;
		}
		return screenFramebuffer.getResolvePath();
	}

	//==============================================================================
	// 바라는 화면 MSAA 가 다음 실행부터 걸리는지. (canvas 길에서 켬과 끔이 지금 캔버스와 다를 때 참, engine 길은 늘 거짓)
	// - canvas 길은 캔버스 antialias 를 켜고 끄는 것만 정하고 표본 수는 브라우저가 정한다.
	//==============================================================================
	/**
	 * @returns { boolean } 다음 실행부터면 참.
	 */
	isScreenMsaaRestartPending() {
		if (this.#screenFramebuffer !== null) {
			return false;
		}
		const isRequestedMultisampled = this.#requestedScreenSampleCount >= 2;
		const isCanvasMultisampled = this.#canvasSampleCount >= 2;
		return isRequestedMultisampled !== isCanvasMultisampled;
	}

	//==============================================================================
	// 화면 프레임 시작. (엔진이 프레임 첫머리, applySettings 앞에 부른다)
	// - engine 길이면 화면 판을 지금 그리는 버퍼 크기와 바라는 표본 수에 맞춰 짓고 묶는다. (그 뒤 null 묶음은 화면 판이다)
	//==============================================================================
	/**
	 * @private
	 */
	beginScreenFrame() {
		const screenFramebuffer = this.#screenFramebuffer;
		if (screenFramebuffer === null || this.#isContextLost) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		screenFramebuffer.beginFrame(webGL2RenderingContext.drawingBufferWidth, webGL2RenderingContext.drawingBufferHeight);
	}

	//==============================================================================
	// 화면 프레임 끝. (엔진이 씬과 개발 정보를 다 그린 뒤, 화면 찍기 앞에 부른다)
	// - engine 길이면 화면 판을 캔버스로 푼다.
	//==============================================================================
	/**
	 * @private
	 */
	endScreenFrame() {
		const screenFramebuffer = this.#screenFramebuffer;
		if (screenFramebuffer === null || this.#isContextLost) {
			return;
		}
		this.flushBatch();
		screenFramebuffer.present();
	}

	//==============================================================================
	// 지금 뷰포트 반환. (디바이스 픽셀, GL 처럼 왼쪽 아래가 원점, GL 에 묻지 않고 기억한 값)
	//==============================================================================
	/**
	 * @returns { Rect } 지금 뷰포트. (위치 x, y 와 크기 너비, 높이, 새 Rect)
	 * @example <caption>지금 뷰포트 크기 읽기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		const viewport = graphic.getCurrentViewport();
	 * 		console.log(viewport.position.x, viewport.position.y, viewport.width, viewport.height);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	getCurrentViewport() {
		const viewport = this.#webGLStateCache.getViewport();
		return Rect.create(viewport[0], viewport[1], viewport[2], viewport[3]);
	}

	//==============================================================================
	// GL 상태 기억 다시 맞추기. (three.js 의 resetState 처럼 바깥 GL 코드가 상태를 바꾼 뒤 부른다)
	// - 엔진은 컨텍스트의 상태 함수(bindFramebuffer, viewport, enable 같은 것)를 가로채 기억하므로, 같은 컨텍스트 객체로 부른 것은 따로 알리지 않아도 된다.
	// - 프로토타입 함수를 직접 부르는 것처럼 가로채지 못한 길로 바꿨을 때 부른다. 기억을 모두 잊고 다음에 읽을 때 GL 에 한 번씩 묻는다.
	//   Graphic 은 묶음과 상태를 따로 기억하지 않고 이 기억에 견주므로, 그 뒤의 2D 그리기도 제 프로그램, 텍스처, 섞기를 다시 건다.
	//==============================================================================
	/**
	 * @example <caption>가로채지 못한 길로 상태를 바꾼 뒤 기억 맞추기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2 } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.runExternalPass((webGL2RenderingContext) => {
	 * 			WebGL2RenderingContext.prototype.viewport.call(webGL2RenderingContext, 0, 0, 64, 64);
	 * 			graphic.resetGLStateCache();
	 * 			console.log(graphic.getCurrentViewport().width);
	 * 		}, { clearDepth: false });
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	resetGLStateCache() {
		this.#webGLStateCache.reset();
	}

	//==============================================================================
	// 드로잉 버퍼 너비 반환. (픽셀, 마지막으로 맞춘 뷰포트)
	//==============================================================================
	/**
	 * @returns { number } 드로잉 버퍼 너비. (픽셀)
	 */
	getDrawingBufferWidth() {
		return this.#appliedViewportWidth;
	}

	//==============================================================================
	// 드로잉 버퍼 높이 반환. (픽셀, 마지막으로 맞춘 뷰포트)
	//==============================================================================
	/**
	 * @returns { number } 드로잉 버퍼 높이. (픽셀)
	 */
	getDrawingBufferHeight() {
		return this.#appliedViewportHeight;
	}

	//==============================================================================
	// 지금 그린 화면 읽기. (너비, 높이, 위에서 아래로 놓인 RGBA. 화면을 넘기기 전에 부른다)
	// - 캔버스처럼 불투명으로 본다. (알파 255)
	//==============================================================================
	/**
	 * @returns { { width: number, height: number, pixels: Uint8Array } } 화면 픽셀. ({ width, height, pixels }, pixels 는 위 줄부터 RGBA, 알파 255)
	 */
	readFramebufferPixels() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const width = System.Math.max(0, this.#appliedViewportWidth);
		const height = System.Math.max(0, this.#appliedViewportHeight);
		const rowByteCount = width * 4;
		const bottomUpPixels = new System.Uint8Array(rowByteCount * height);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.PACK_ALIGNMENT, 1);
		webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, bottomUpPixels);
		const topDownPixels = new System.Uint8Array(rowByteCount * height);
		for (let rowIndex = 0; rowIndex < height; rowIndex++) {
			const sourceStart = (height - 1 - rowIndex) * rowByteCount;
			topDownPixels.set(bottomUpPixels.subarray(sourceStart, sourceStart + rowByteCount), rowIndex * rowByteCount);
		}
		for (let alphaIndex = 3; alphaIndex < topDownPixels.length; alphaIndex += 4) {
			topDownPixels[alphaIndex] = 255;
		}
		return { width: width, height: height, pixels: topDownPixels };
	}

	//==============================================================================
	// 셰이더 프로그램 반환.
	//==============================================================================
	/**
	 * @returns { ShaderProgram } 지금 쓰는 셰이더 프로그램. (바꿔 끼운 것이 있으면 그것)
	 */
	getShaderProgram() {
		if (this.#shaderProgramOverride) {
			return this.#shaderProgramOverride;
		}
		return this.#shaderProgram;
	}

	//==============================================================================
	// 셰이더 프로그램 바꿔 끼우기. (null 이면 기본 프로그램으로 복귀)
	// - 기본 프로그램과 같은 어트리뷰트 위치 / 유니폼 이름(projectionMatrix, modelMatrix, mainColor, tintColor, globalAlpha, mainTexture)을 갖춰야 한다.
	//==============================================================================
	/**
	 * @param { ShaderProgram | null } shaderProgram 바꿔 끼울 셰이더 프로그램. (null 이면 기본 프로그램)
	 */
	setShaderProgramOverride(shaderProgram) {
		this.breakGeometryRecord();
		this.flushBatch();
		this.#shaderProgramOverride = shaderProgram;
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const activeShaderProgram = this.getShaderProgram();
		this.useShaderProgram(activeShaderProgram);
		const projectionMatrixLocation = activeShaderProgram.getUniformLocation("projectionMatrix");
		webGL2RenderingContext.uniformMatrix3fv(projectionMatrixLocation, false, this.#projectionMatrixArray);
		const mainTextureLocation = activeShaderProgram.getUniformLocation("mainTexture");
		webGL2RenderingContext.uniform1i(mainTextureLocation, 0);
		this.applyImageMipmapBias(activeShaderProgram);
	}

	//==============================================================================
	// 렌더 상태 복구. (외부 WebGL 패스가 프로그램 / 버텍스 어레이 / 뷰포트를 바꾼 뒤 Graphic 출력을 이어갈 때)
	//==============================================================================
	restoreRenderState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.viewport(0, 0, this.#appliedViewportWidth, this.#appliedViewportHeight);
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		this.#isClipScissorEnabled = false;
		const shaderProgram = this.getShaderProgram();
		this.useShaderProgram(shaderProgram);
		webGL2RenderingContext.bindVertexArray(this.getVertexArray());
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, this.getVertexBuffer());
		const projectionMatrixLocation = shaderProgram.getUniformLocation("projectionMatrix");
		webGL2RenderingContext.uniformMatrix3fv(projectionMatrixLocation, false, this.#projectionMatrixArray);
		const mainTextureLocation = shaderProgram.getUniformLocation("mainTexture");
		webGL2RenderingContext.uniform1i(mainTextureLocation, 0);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		const blendMode = this.getBlendMode();
		this.setBlendMode(blendMode);
	}

	//==============================================================================
	// 셰이더 프로그램 쓰게 하기. (상태 캐시가 이미 이 프로그램을 쓴다고 기억하면 다시 걸지 않는다)
	// - Graphic 은 쓰게 한 프로그램을 따로 기억하지 않는다. 게임이 같은 컨텍스트로 다른 프로그램을 쓰게 해도 다음 그리기가 제 프로그램을 다시 건다.
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram 쓸 셰이더 프로그램.
	 */
	useShaderProgram(shaderProgram) {
		shaderProgram.useProgram();
	}

	//==============================================================================
	// 0 번 텍스처 유닛에 텍스처 묶기. (상태 캐시가 이미 묶였다고 기억하면 다시 묶지 않는다)
	// - 활성 유닛이 0 번이 아니면 0 번으로 돌린다. (게임이 다른 유닛을 활성으로 두고 돌아와도 0 번에 묶는다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture 묶을 텍스처.
	 */
	bindTexture(texture) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const webGLStateCache = this.#webGLStateCache;
		const textureUnit = webGL2RenderingContext.TEXTURE0;
		if (!webGLStateCache.isActiveTexture(textureUnit)) {
			webGL2RenderingContext.activeTexture(textureUnit);
		}
		if (webGLStateCache.isTextureBound(textureUnit, webGL2RenderingContext.TEXTURE_2D, texture)) {
			return;
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	}

	//==============================================================================
	// 2D 그리기 상태 맞추기. (그리기 바로 앞에서 부른다)
	// - 섞기(켬, FUNC_ADD, 지금 블렌드 모드의 인자), 깊이 시험과 면 가리기 끔, 드로잉 버퍼 전체 뷰포트, 자르기 가위가 아니면 가위 끔.
	// - 상태 캐시가 이미 그렇다고 기억하는 것은 다시 걸지 않는다. (바뀌지 않은 프레임에는 GL 을 더 부르지 않는다)
	//   게임이 runExternalPass 밖에서 같은 컨텍스트로 이것들을 바꿔 두고 돌아와도 다음 2D 그리기가 맞게 된다.
	//==============================================================================
	/**
	 * @private
	 */
	applyDrawState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const webGLStateCache = this.#webGLStateCache;
		if (!webGLStateCache.isCapabilitySet(webGL2RenderingContext.BLEND, true)) {
			webGL2RenderingContext.enable(webGL2RenderingContext.BLEND);
		}
		if (!webGLStateCache.isCapabilitySet(webGL2RenderingContext.DEPTH_TEST, false)) {
			webGL2RenderingContext.disable(webGL2RenderingContext.DEPTH_TEST);
		}
		if (!webGLStateCache.isCapabilitySet(webGL2RenderingContext.CULL_FACE, false)) {
			webGL2RenderingContext.disable(webGL2RenderingContext.CULL_FACE);
		}
		if (!this.#isClipScissorEnabled && !webGLStateCache.isCapabilitySet(webGL2RenderingContext.SCISSOR_TEST, false)) {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		if (!webGLStateCache.isBlendEquation(webGL2RenderingContext.FUNC_ADD)) {
			webGL2RenderingContext.blendEquation(webGL2RenderingContext.FUNC_ADD);
		}
		let blendFunction = this.#blendFunctionTable.get(this.#blendMode);
		if (!blendFunction) {
			blendFunction = this.#blendFunctionTable.get("source-over");
		}
		if (!webGLStateCache.isBlendFunction(blendFunction[0], blendFunction[1])) {
			webGL2RenderingContext.blendFunc(blendFunction[0], blendFunction[1]);
		}
		if (!webGLStateCache.isViewport(0, 0, this.#appliedViewportWidth, this.#appliedViewportHeight)) {
			webGL2RenderingContext.viewport(0, 0, this.#appliedViewportWidth, this.#appliedViewportHeight);
		}
	}

	//==============================================================================
	// 기본 경로의 버텍스 어레이와 정점 버퍼 묶기. (상태 캐시가 이미 묶였다고 기억하면 다시 묶지 않는다)
	//==============================================================================
	/**
	 * @private
	 */
	bindDefaultVertexArray() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const webGLStateCache = this.#webGLStateCache;
		const vertexArray = this.getVertexArray();
		if (!webGLStateCache.isVertexArrayBound(vertexArray)) {
			webGL2RenderingContext.bindVertexArray(vertexArray);
		}
		const vertexBuffer = this.#vertexBuffer;
		if (!webGLStateCache.isArrayBufferBound(vertexBuffer)) {
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBuffer);
		}
	}

	//==============================================================================
	// 3D 가 쓴 스텐실 비우기. (스텐실 자르기가 걸리지 않은 때 자르기를 적기 앞과 깊이를 비울 때, 3D 가 쓴 값이 없으면 아무것도 하지 않는다)
	// - 3D 렌더러는 스텐실에 쓴 판을 상태 캐시에 적어 둔다. (WebGLStateCache.markStencilWritten) 자르기는 0 에서 하나씩 더해 적으므로 남은 값이 있으면 어긋난다.
	// - 스텐실 자르기 안에서는 3D 가 스텐실을 쓰지 않으니 비울 것이 없다. (Renderer3D.isStencilDrawable)
	//==============================================================================
	/**
	 * @private
	 */
	clearWrittenStencil() {
		if (this.#stencilClipDepth !== 0 || !this.#webGLStateCache.takeStencilWritten()) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const isScissorTestEnabled = webGL2RenderingContext.isEnabled(webGL2RenderingContext.SCISSOR_TEST);
		if (isScissorTestEnabled) {
			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		}
		webGL2RenderingContext.stencilMask(0xFF);
		webGL2RenderingContext.clearBufferiv(webGL2RenderingContext.STENCIL, 0, ZERO_STENCIL_VALUE_LIST);
		if (isScissorTestEnabled) {
			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		}
	}

	//==============================================================================
	// 깊이 버퍼 비우기. (2D 그리기 사이에 3D 를 끼우기 전에, 앞의 3D 가 쓴 스텐실이 있으면 그것도 비운다)
	// - 자르기(beginClipRect, 스텐실)를 건 뒤 그리는 도중에 깊이를 비우면 갤럭시 폴드3(Adreno 660)의 드라이버가 3D 를 하나도 그리지 못한 일이 있다.
	//   자르기 안에 3D 를 그릴 노드는 beginClipRect 앞에서 이것을 부르고, runExternalPass 에는 clearDepth: false 를 준다.
	//==============================================================================
	clearDepthBuffer() {
		this.flushBatch();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.depthMask(true);
		webGL2RenderingContext.clear(webGL2RenderingContext.DEPTH_BUFFER_BIT);
		this.clearWrittenStencil();
	}

	//==============================================================================
	// 2D 그리기 사이에 WebGL 패스 끼우기. (앞의 2D 묶음을 그리고, 깊이를 비운 뒤 callback, 끝나면 restoreRenderState)
	// - callback 은 WebGL2 컨텍스트를 받아 프로그램, 버텍스 어레이, 뷰포트, 섞기, 깊이, 면 가리기를 마음대로 바꿔도 된다. (스텐실 자르기는 그대로 걸려 있고, 스텐실 상태는 되돌리지 않으므로 바꾸지 않는다)
	// - 3D 렌더러의 스텐실(StencilState)은 렌더러가 그리기마다 풀고, 쓴 값은 다음 2D 스텐실 자르기나 다음 3D 의 깊이 비우기가 비운다. 스텐실 자르기가 걸려 있으면 렌더러가 스텐실을 쓰지 않는다.
	// - callback 이 던지면 상태를 되돌린 뒤 다시 던진다.
	// - 이 함수 밖에서 같은 컨텍스트로 WebGL 을 써도 다음 2D 그리기가 프로그램, 버텍스 어레이, 텍스처 유닛, 섞기, 깊이, 면 가리기, 가위, 뷰포트를 상태 캐시에 견주어 다시 건다.
	//   남는 약속은 둘이다. 2D 는 지금 묶인 프레임 버퍼에 그리므로 게임 프레임 버퍼를 묶었으면 들어올 때 것으로 돌려 두고, 스텐실 상태는 바꾸지 않는다.
	//==============================================================================
	/**
	 * @param { Function } callback (webGL2RenderingContext) => any
	 * @param { object } [options] { clearDepth 깊이를 비울지 (기본 true, 자르기 안이면 clearDepthBuffer 머리말) }
	 * @returns { any } callback 이 돌려준 것.
	 * @example <caption>2D 사이에 WebGL 직접 그리기 끼우기</caption>
	 * import { Engine, EngineConfiguration, Scene, Vector2, Rect } from "./build/vanilla.js";
	 *
	 * class MainScene extends Scene {
	 * 	draw(graphic) {
	 * 		super.draw(graphic);
	 * 		graphic.setFillColor("#888888");
	 * 		graphic.drawRect(Rect.create(0, 0, 640, 360));
	 * 		graphic.runExternalPass((webGL2RenderingContext) => {
	 * 			webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
	 * 			webGL2RenderingContext.scissor(20, 20, 100, 100);
	 * 			webGL2RenderingContext.clearColor(0.2, 0.4, 0.8, 1);
	 * 			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
	 * 			webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
	 * 		}, { clearDepth: false });
	 * 		graphic.setFillColor("#ffffff");
	 * 		graphic.drawCircle(Vector2.create(320, 180), 40);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	runExternalPass(callback, options = {}) {
		this.breakGeometryRecord();
		const isDepthCleared = options.clearDepth !== false;
		this.flushBatch();
		if (isDepthCleared) {
			this.clearDepthBuffer();
		}
		// 셰이더 자르기는 바깥 패스가 모르므로 그동안 스텐실에 적어 둔다.
		const shaderClipCount = this.writeShaderClipsToStencil(true);
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		try {
			return callback(webGL2RenderingContext);
		}
		finally {
			this.restoreRenderState();
			if (shaderClipCount > 0) {
				this.writeShaderClipsToStencil(false);
			}
			else {
				this.restoreStencilClipState();
			}
		}
	}

	//==============================================================================
	// 스텐실 자르기 상태 되돌리기. (바깥 패스가 스텐실 테스트나 비교, 마스크를 바꾸고 돌아온 때)
	// - 걸린 스텐실 자르기가 있으면 그 깊이와 같은 화소만 그리게, 없으면 스텐실 테스트를 끈다.
	//==============================================================================
	/**
	 * @private
	 */
	restoreStencilClipState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.stencilMask(0xFF);
		webGL2RenderingContext.stencilOp(webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP, webGL2RenderingContext.KEEP);
		const stencilDepth = this.#stencilClipDepth;
		if (stencilDepth === 0) {
			webGL2RenderingContext.disable(webGL2RenderingContext.STENCIL_TEST);
			return;
		}
		webGL2RenderingContext.enable(webGL2RenderingContext.STENCIL_TEST);
		webGL2RenderingContext.stencilFunc(webGL2RenderingContext.EQUAL, stencilDepth, 0xFF);
	}

	//==============================================================================
	// 버텍스 어레이 반환.
	//==============================================================================
	/**
	 * @returns { WebGLVertexArrayObject } 버텍스 어레이.
	 */
	getVertexArray() {
		return this.#vertexArray;
	}

	//==============================================================================
	// 버텍스 버퍼 반환.
	//==============================================================================
	/**
	 * @returns { WebGLBuffer } 버텍스 버퍼.
	 */
	getVertexBuffer() {
		return this.#vertexBuffer;
	}

	//==============================================================================
	// 스크래치 버텍스 데이터 반환.
	//==============================================================================
	/**
	 * @returns { Float32Array } 스크래치 버텍스 데이터. (정점마다 x, y, u, v)
	 */
	getVertexData() {
		return this.#vertexData;
	}

	//==============================================================================
	// 흰색 텍스처 반환. (단색 도형용)
	//==============================================================================
	/**
	 * @returns { WebGLTexture } 1x1 흰색 텍스처.
	 */
	getWhiteTexture() {
		return this.#whiteTexture;
	}

	//==============================================================================
	// 흰색 색상 반환. (이미지/텍스트 출력용 기본 색상)
	//==============================================================================
	/**
	 * @returns { Color } 흰색. (나눠 쓰므로 고치지 않는다)
	 */
	getWhiteColor() {
		return this.#whiteColor;
	}

	//==============================================================================
	// 이미지 텍스처 캐시 반환.
	//==============================================================================
	/**
	 * @returns { ImageTextureCache } 이미지 텍스처 캐시.
	 */
	getImageTextureCache() {
		return this.#imageTextureCache;
	}

	//==============================================================================
	// 문자열 텍스처 캐시 반환.
	//==============================================================================
	/**
	 * @returns { TextStringTextureCache } 문자열 텍스처 캐시.
	 */
	getTextStringTextureCache() {
		return this.#textStringTextureCache;
	}

	//==============================================================================
	// 이름으로 담아 둔 바꿔 끼울 셰이더 프로그램 반환. (없으면 createShaderSource 가 준 소스로 만들어 담는다)
	// - 어트리뷰트 위치를 기본 프로그램과 같게 고정해 링크하므로 기본 버텍스 어레이를 그대로 쓴다.
	// - 만들기에 실패하면 한 번만 알리고 null 을 담아 두어 다시 만들지 않는다.
	//==============================================================================
	/**
	 * @param { string } programGroupName 묶음 이름. (효과 종류 같은 것, 열쇠의 앞)
	 * @param { string } programName 프로그램 이름. (열쇠의 뒤)
	 * @param { () => [string, string] } createShaderSource 담긴 것이 없을 때만 부르는 함수. ([버텍스 소스, 프래그먼트 소스], GLSL ES 3.00)
	 * @returns { ShaderProgram | null } 담아 둔 프로그램. 만들기에 실패했으면 null. (그 뒤로도 null)
	 *
	 * @example <caption>흑백 셰이더로 바꿔 끼워 도형 그리기</caption>
	 * import { Engine, EngineConfiguration, Scene, Color, Rect } from "./build/vanilla.js";
	 *
	 * const VERTEXSHADER_SOURCE = `#version 300 es
	 * in vec2 vertexPosition;
	 * in vec2 vertexTextureCoordinate;
	 * uniform mat3 projectionMatrix;
	 * uniform mat3 modelMatrix;
	 * out vec2 fragmentTextureCoordinate;
	 * void main() {
	 * 	vec3 transformedPosition = projectionMatrix * (modelMatrix * vec3(vertexPosition, 1.0));
	 * 	gl_Position = vec4(transformedPosition.xy, 0.0, 1.0);
	 * 	fragmentTextureCoordinate = vertexTextureCoordinate;
	 * }
	 * `;
	 * const GRAY_FRAGMENTSHADER_SOURCE = `#version 300 es
	 * precision highp float;
	 * in vec2 fragmentTextureCoordinate;
	 * uniform sampler2D mainTexture;
	 * uniform vec4 mainColor;
	 * uniform float globalAlpha;
	 * out vec4 outputColor;
	 * void main() {
	 * 	vec4 textureColor = texture(mainTexture, fragmentTextureCoordinate);
	 * 	float gray = dot(textureColor.rgb * mainColor.rgb, vec3(0.299, 0.587, 0.114));
	 * 	float alpha = textureColor.a * mainColor.a * globalAlpha;
	 * 	outputColor = vec4(vec3(gray) * alpha, alpha);
	 * }
	 * `;
	 *
	 * class MainScene extends Scene {
	 * 	preDraw(graphic) {
	 * 		super.preDraw(graphic);
	 * 		const shaderProgram = graphic.resolveShaderProgram("example", "gray", () => [VERTEXSHADER_SOURCE, GRAY_FRAGMENTSHADER_SOURCE]);
	 * 		graphic.setShaderProgramOverride(shaderProgram);
	 * 		graphic.setFillColor(new Color(1, 0.4, 0.2, 1));
	 * 		graphic.drawRect(Rect.create(220, 100, 200, 160));
	 * 		graphic.setShaderProgramOverride(null);
	 * 	}
	 * }
	 *
	 * const engineConfiguration = new EngineConfiguration();
	 * const engine = new Engine(engineConfiguration);
	 * engine.run(new MainScene());
	 */
	resolveShaderProgram(programGroupName, programName, createShaderSource) {
		const cacheKey = `${programGroupName}\u0000${programName}`;
		if (this.#resolvedShaderProgramTable.has(cacheKey)) {
			return this.#resolvedShaderProgramTable.get(cacheKey);
		}
		const [vertexShaderSource, fragmentShaderSource] = createShaderSource();
		const attributeLocationTable = {
			vertexPosition: this.#shaderProgram.getAttributeLocation("vertexPosition"),
			vertexTextureCoordinate: this.#shaderProgram.getAttributeLocation("vertexTextureCoordinate"),
		};
		let shaderProgram = null;
		try {
			shaderProgram = new ShaderProgram(this.getWebGL2RenderingContext(), vertexShaderSource, fragmentShaderSource, attributeLocationTable);
		}
		catch (error) {
			console.error(`Graphic: shader program "${programGroupName}.${programName}" failed: ${error && error.message !== undefined ? error.message : error}`);
			// 컨텍스트를 잃은 탓이면 기억하지 않는다. (되살린 뒤 다시 짓는다)
			if (!reportShaderBuildFailure(this.getWebGL2RenderingContext(), `${programGroupName}.${programName}`, error)) {
				return null;
			}
			shaderProgram = null;
		}
		this.#resolvedShaderProgramTable.set(cacheKey, shaderProgram);
		return shaderProgram;
	}
}
