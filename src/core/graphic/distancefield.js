//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 거리장 텍셀 하나에 굽는 화소 수. (가로 세로 각각, 두 배로 크게 구운 덮인 정도에서 윤곽을 찾는다)
export const DISTANCE_FIELD_SAMPLE_SCALE = 2;

// 거리장이 담는 거리. (윤곽에서 안팎으로 이 텍셀 수까지, 그보다 멀면 0 이나 255)
export const DISTANCE_FIELD_SPREAD = 3;

// 거리장을 굽는 글자 크기 목록. (텍셀, 화면 크기보다 크거나 같은 가장 작은 것을 고른다. 가장 큰 것을 넘는 글자는 그것을 키워 그린다)
export const DISTANCE_FIELD_FONT_SIZE_LIST = System.Object.freeze([16, 24, 32, 48, 64, 96, 128]);

// 윤곽으로 보는 덮인 정도. (0 ~ 255 의 반)
const CONTOUR_VALUE = 127.5;


//==============================================================================
// 화면 크기에 맞는 거리장 글자 크기.
//==============================================================================
/**
 * @param { number } deviceFontSize 화면에 그려지는 글자 크기. (디바이스 픽셀)
 * @returns { number } 거리장을 굽는 글자 크기. (텍셀)
 */
export function selectDistanceFieldFontSize(deviceFontSize) {
	for (const fontSize of DISTANCE_FIELD_FONT_SIZE_LIST) {
		if (deviceFontSize <= fontSize) {
			return fontSize;
		}
	}
	return DISTANCE_FIELD_FONT_SIZE_LIST[DISTANCE_FIELD_FONT_SIZE_LIST.length - 1];
}


//==============================================================================
// 윤곽 조각 하나를 둘레 텍셀의 가장 가까운 거리에 견주기. (거리는 화소 단위의 제곱)
//==============================================================================
/**
 * @param { Float32Array } squaredDistances 텍셀마다 지금까지 가장 가까운 거리의 제곱.
 * @param { number } texelWidth
 * @param { number } texelHeight
 * @param { number } reach 담는 거리. (화소)
 * @param { number } startX
 * @param { number } startY
 * @param { number } endX
 * @param { number } endY
 */
function writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, startX, startY, endX, endY) {
	const deltaX = endX - startX;
	const deltaY = endY - startY;
	const squaredLength = deltaX * deltaX + deltaY * deltaY;
	const firstColumn = System.Math.max(System.Math.ceil((System.Math.min(startX, endX) - reach - 1) / DISTANCE_FIELD_SAMPLE_SCALE), 0);
	const lastColumn = System.Math.min(System.Math.floor((System.Math.max(startX, endX) + reach - 1) / DISTANCE_FIELD_SAMPLE_SCALE), texelWidth - 1);
	const firstRow = System.Math.max(System.Math.ceil((System.Math.min(startY, endY) - reach - 1) / DISTANCE_FIELD_SAMPLE_SCALE), 0);
	const lastRow = System.Math.min(System.Math.floor((System.Math.max(startY, endY) + reach - 1) / DISTANCE_FIELD_SAMPLE_SCALE), texelHeight - 1);
	for (let row = firstRow; row <= lastRow; ++row) {
		const offsetY = row * DISTANCE_FIELD_SAMPLE_SCALE + 1 - startY;
		const rowOffset = row * texelWidth;
		for (let column = firstColumn; column <= lastColumn; ++column) {
			const offsetX = column * DISTANCE_FIELD_SAMPLE_SCALE + 1 - startX;
			let ratio = 0;
			if (squaredLength > 0) {
				ratio = System.Math.min(System.Math.max((offsetX * deltaX + offsetY * deltaY) / squaredLength, 0), 1);
			}
			const distanceX = offsetX - deltaX * ratio;
			const distanceY = offsetY - deltaY * ratio;
			const squaredDistance = distanceX * distanceX + distanceY * distanceY;
			if (squaredDistance < squaredDistances[rowOffset + column]) {
				squaredDistances[rowOffset + column] = squaredDistance;
			}
		}
	}
}


//==============================================================================
// 덮인 정도(안티앨리어싱한 글자 마스크)를 부호 있는 거리장으로 바꾸기. (러스트 create_distance_field 와 같은 셈)
// - 이웃한 네 화소 가운데마다 덮인 정도가 반이 되는 자리를 이어 윤곽 조각을 찾고(마칭 스퀘어), 텍셀 가운데에서 가장 가까운 조각까지의 거리를 잰다.
//   덮인 정도의 가운데만 쓰므로, 글자 래스터가 가장자리를 넓게 번지게 칠해도(윈도우 ClearType 평균 같은) 윤곽은 제자리에 남는다.
// - 값은 윤곽이 127.5, 안쪽이 크고 바깥쪽이 작다. DISTANCE_FIELD_SPREAD 텍셀이 127.5 다.
//==============================================================================
/**
 * @param { Uint8Array } coverage 덮인 정도. (위 줄부터 화소마다 한 바이트)
 * @param { number } width 화소 너비. (DISTANCE_FIELD_SAMPLE_SCALE 의 배수)
 * @param { number } height 화소 높이. (DISTANCE_FIELD_SAMPLE_SCALE 의 배수)
 * @returns { Uint8Array } 거리장. (너비와 높이가 DISTANCE_FIELD_SAMPLE_SCALE 로 나눈 값, 텍셀마다 한 바이트)
 */
export function createDistanceField(coverage, width, height) {
	const texelWidth = System.Math.floor(width / DISTANCE_FIELD_SAMPLE_SCALE);
	const texelHeight = System.Math.floor(height / DISTANCE_FIELD_SAMPLE_SCALE);
	const reach = DISTANCE_FIELD_SPREAD * DISTANCE_FIELD_SAMPLE_SCALE;
	const squaredDistances = new Float32Array(texelWidth * texelHeight).fill(reach * reach);

	// 윤곽 조각 찾기. (화소 가운데 네 개가 이루는 칸마다, 안쪽 모서리의 비트로 조각을 고른다)
	for (let positionY = 0; positionY < height - 1; ++positionY) {
		for (let positionX = 0; positionX < width - 1; ++positionX) {
			const offset = positionY * width + positionX;
			const topLeft = coverage[offset];
			const topRight = coverage[offset + 1];
			const bottomLeft = coverage[offset + width];
			const bottomRight = coverage[offset + width + 1];
			const cornerMask = (topLeft > CONTOUR_VALUE ? 1 : 0) | (topRight > CONTOUR_VALUE ? 2 : 0) | (bottomRight > CONTOUR_VALUE ? 4 : 0) | (bottomLeft > CONTOUR_VALUE ? 8 : 0);
			if (cornerMask === 0 || cornerMask === 15) {
				continue;
			}
			const centerX = positionX + 0.5;
			const centerY = positionY + 0.5;
			const topX = centerX + (CONTOUR_VALUE - topLeft) / (topRight - topLeft);
			const bottomX = centerX + (CONTOUR_VALUE - bottomLeft) / (bottomRight - bottomLeft);
			const leftY = centerY + (CONTOUR_VALUE - topLeft) / (bottomLeft - topLeft);
			const rightY = centerY + (CONTOUR_VALUE - topRight) / (bottomRight - topRight);
			let shapeMask = cornerMask;
			if (cornerMask === 5 || cornerMask === 10) {
				// 마주 보는 두 모서리만 안쪽인 칸은 가운데 값으로 이어졌는지 가른다. (이어졌으면 바깥쪽 두 모서리를 떼어 낸다)
				const isCenterInside = topLeft + topRight + bottomLeft + bottomRight > CONTOUR_VALUE * 4;
				shapeMask = isCenterInside === (cornerMask === 5) ? 16 : 17;
			}
			switch (shapeMask) {
				case 1:
				case 14: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, centerX, leftY, topX, centerY);
					break;
				}
				case 2:
				case 13: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, topX, centerY, centerX + 1, rightY);
					break;
				}
				case 4:
				case 11: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, centerX + 1, rightY, bottomX, centerY + 1);
					break;
				}
				case 8:
				case 7: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, bottomX, centerY + 1, centerX, leftY);
					break;
				}
				case 3:
				case 12: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, centerX, leftY, centerX + 1, rightY);
					break;
				}
				case 6:
				case 9: {
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, topX, centerY, bottomX, centerY + 1);
					break;
				}
				case 16: {
					// 오른쪽 위와 왼쪽 아래 모서리를 떼어 낸다.
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, topX, centerY, centerX + 1, rightY);
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, bottomX, centerY + 1, centerX, leftY);
					break;
				}
				default: {
					// 왼쪽 위와 오른쪽 아래 모서리를 떼어 낸다.
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, centerX, leftY, topX, centerY);
					writeSegmentDistance(squaredDistances, texelWidth, texelHeight, reach, centerX + 1, rightY, bottomX, centerY + 1);
					break;
				}
			}
		}
	}

	// 안팎 가르기와 8 비트로 담기. (텍셀 가운데는 화소 넷이 만나는 점이라 넷의 평균이 그 자리의 덮인 정도다)
	const distanceField = new Uint8Array(texelWidth * texelHeight);
	for (let row = 0; row < texelHeight; ++row) {
		for (let column = 0; column < texelWidth; ++column) {
			const offset = row * DISTANCE_FIELD_SAMPLE_SCALE * width + column * DISTANCE_FIELD_SAMPLE_SCALE;
			const isInside = coverage[offset] + coverage[offset + 1] + coverage[offset + width] + coverage[offset + width + 1] > CONTOUR_VALUE * 4;
			const texelIndex = row * texelWidth + column;
			const normalizedDistance = System.Math.sqrt(squaredDistances[texelIndex]) / reach;
			distanceField[texelIndex] = System.Math.floor(CONTOUR_VALUE + (isInside ? normalizedDistance : -normalizedDistance) * CONTOUR_VALUE + 0.5);
		}
	}
	return distanceField;
}
