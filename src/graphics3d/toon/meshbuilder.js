//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../../base/matrix4.js";


/**
 * @example <caption>기본 도형을 이어 붙인 모형 하나를 짓고 그리기</caption>
 * import { ToonRenderer, MeshBuilder, createPartMatrix, createCapsuleGeometry, createSphereGeometry, createCylinderGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * const bodyMatrix = createPartMatrix(null, [0, 0.6, 0], null, null);
 * builder.addPart(createCapsuleGeometry(0.3, 0.5, 6, 16), bodyMatrix, "#f0c8a0");
 * builder.addPart(createSphereGeometry(0.28, 20, 14), createPartMatrix(bodyMatrix, [0, 0.65, 0], null, null), "#f8e0c8", { outlineWidth: 0.015 });
 * builder.addPart(createCylinderGeometry(0, 0.12, 0.3, 12), createPartMatrix(bodyMatrix, [0, 1.05, 0], null, null), "#d04040", { glow: 0.5 });
 * builder.addPart(createBoxGeometry(2, 0.1, 2), Matrix4.createTranslation(0, -0.05, 0), "#708060", { hasOutline: false });
 * const mesh = renderer.createMesh(builder.readArrays());
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 3), Vector3.create(0, 0.8, 0), Vector3.create(0, 1, 0));
 * renderer.beginFrameWithCamera(camera);
 * renderer.drawMesh(mesh, Matrix4.createIdentity());
 * renderer.endFrame();
 */


//==============================================================================
// 3D 모형 짓기. (기본 도형을 코드로 지어 꼭짓점 배열 하나에 담음)
//
// 툰 3D(점토 같은 한 색 재질과 바깥선)를 그릴 꼭짓점 배열을 짓는다. 한 게임의 판 3D 에서 왔다. (three.js 의 기본 도형과 같은 꼴)
//   - 도형은 가운데가 원점인 자기 좌표로 짓는다. 부품을 더할 때 자리, 돌림, 크기를 곱해 한 덩어리에 담는다.
//   - 꼭짓점 하나는 자리 3, 노멀 3, 색 3(sRGB), 재질 2(빛남의 세기, 빛을 받지 않음), 무늬 4(무늬 번호, 무늬 색) 이다. 무늬 번호와 색의 뜻은 그리는 셰이더가 정한다. (0 이면 무늬 없음)
//   - 텍스처 좌표(UV)는 꼭짓점 배열 밖의 uvData 에 꼭짓점마다 2 씩 따로 담는다. UV 를 준 꼭짓점이 하나라도 있으면 나머지는 0 으로 채운다. (도형의 uvs, addTriangles 의 uvs)
//   - 2 번 UV 도 같은 꼴로 uv1Data 에 담는다. (도형의 uvs1, addTriangles 의 uvs1, GLB 의 TEXCOORD_1, 천사 고리처럼 두 번째 펼침을 읽는 것)
//     (0, 0) 이 그림의 왼쪽 위다. (glTF 와 같음) 기본 도형은 모두 uvs 를 짓는다. 도형마다의 펼침은 아래 '기본 도형' 머리말과 각 함수 설명에 있다.
//   - 재질 범위(materialRanges)는 몸의 꼭짓점 번호 가운데 한 재질이 든 자리다. GLB 읽기가 프리미티브마다 담는다. (재질 이름, extras, 텍스처, ToonRenderer.drawMesh 의 indexStart, indexCount)
//   - 바깥선은 부품을 조금 키운 사본이다. 뒷면만 그리므로 따로 담는다. (inverted hull)
//   - 삼각형의 감기는 꼭짓점 노멀을 보고 바깥이 앞면이 되게 맞춘다. (뒷면 가리기와 바깥선이 감기에 기댐)
//==============================================================================

// 꼭짓점 하나의 수 개수. (자리 3, 노멀 3, 색 3, 재질 2, 무늬 4)
export const VERTEX_FLOAT_COUNT = 15;
// 뼈대가 있는 모형의 꼭짓점마다 따로 담는 수 개수. (뼈대 번호 4, 무게 4)
export const SKIN_FLOAT_COUNT = 8;

// 바깥선의 기본 굵기. (칸 폭 1 에 대한, 판 위의 바깥선은 모두 이 굵기 하나)
const DEFAULT_OUTLINE_WIDTH = 0.02;
// addPart 의 기본 무늬 칸. (detail 을 주지 않으면 0, 0, 0, 0)
const DEFAULT_DETAIL = [0, 0, 0, 0];

// 바깥선을 모서리에서 더 밀 때 쓰는 가장 작은 코사인. (뾰족한 끝이 굵기의 1.18 배보다 튀지 않게, readOutlineOffsets)
//   0.5(두 배)였을 때 면마다 꺾인 뾰족한 결정의 끝에서 선이 두 배로 뭉쳤다. 더 뾰족한 끝은 그 둘레의 면 쪽 선이 조금 가늘어진다.
const MINIMUM_OUTLINE_MITER_COSINE = 0.85;

// 감기를 맞출 때 넓이가 이보다 작은 삼각형은 그대로 둔다. (구의 극처럼 겹친 점)
const DEGENERATE_AREA = 1e-12;


//==============================================================================
// 색 글자를 sRGB 세 수로. ("#rrggbb" → [r, g, b], 0 ~ 1)
//==============================================================================
/**
 * @param { string } colorText - "#rrggbb" 색 글자.
 * @returns { Array<number> } [r, g, b] sRGB. (0 ~ 1)
 * @example <caption>색 글자를 addQuad 의 색으로</caption>
 * import { readColorValues, MeshBuilder } from "./vanilla.js";
 * const color = readColorValues("#80c040");
 * const builder = new MeshBuilder();
 * builder.addQuad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, 1, 0], color, 0, null, false);
 * const arrays = builder.readArrays();
 */
export function readColorValues(colorText) {
	const value = System.parseInt(colorText.slice(1), 16);
	return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

//==============================================================================
// 자리, 돌림, 크기로 변환 행렬 짓기. (부모 행렬 뒤에 곱함, 돌림은 three.js 의 기본 차례 XYZ)
//==============================================================================
/**
 * @param { Matrix4 | null } parentMatrix - 부모 행렬. (null 이면 단위 행렬)
 * @param { Array<number> } position [x, y, z]
 * @param { Array<number> | null } rotation [x, y, z] 라디안.
 * @param { Array<number> | null } scale [x, y, z]
 * @returns { Matrix4 } 부모 x 자리 x 돌림 x 크기 행렬. (새 행렬)
 * @example <caption>몸에 딸린 팔을 부모 행렬로 놓기</caption>
 * import { MeshBuilder, createPartMatrix, createBoxGeometry, createCapsuleGeometry } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * const bodyMatrix = createPartMatrix(null, [0, 1, 0], [0, Math.PI / 4, 0], null);
 * const armMatrix = createPartMatrix(bodyMatrix, [0.4, 0.1, 0], [0, 0, -0.6], [1, 1.5, 1]);
 * builder.addPart(createBoxGeometry(0.5, 0.6, 0.3), bodyMatrix, "#4080c0");
 * builder.addPart(createCapsuleGeometry(0.08, 0.3, 4, 10), armMatrix, "#f0c8a0");
 */
export function createPartMatrix(parentMatrix, position, rotation, scale) {
	const matrix = parentMatrix !== null ? parentMatrix.clone() : Matrix4.createIdentity();
	matrix.translate(position[0], position[1], position[2]);
	if (rotation !== null) {
		matrix.rotateX(rotation[0]);
		matrix.rotateY(rotation[1]);
		matrix.rotateZ(rotation[2]);
	}
	if (scale !== null) {
		matrix.scale(scale[0], scale[1], scale[2]);
	}
	return matrix;
}


//==============================================================================
// 기본 도형. ({ positions, normals, indices, uvs }, 가운데가 원점)
//   - uvs 는 점마다 텍스처 좌표 둘이다. (기본 도형은 모두 짓는다, 직접 지은 도형은 없어도 된다)
//     v 는 위가 0 이다. (그림의 첫 줄이 v 0, GLB 의 TEXCOORD_0 과 같은 방향, 엔진은 그림을 뒤집지 않고 올린다)
//   - 정석: 업계 기본 도형(three.js 의 원기둥, 돌려 깎기, 캡슐, 고리, 다면체)의 펼침 자리를 따르고 v 만 1 - v 로 뒤집었다. (같은 그림이 같은 쪽으로 붙는다)
//   - 세모는 노멀 쪽에서 보아 시계 반대로 감는다. (GL 의 앞면, 뒷면 가리기와 한쪽만 부딪히는 충돌 메시에 그대로 쓴다)
//   - Y 축을 도는 도형(원기둥, 구, 돌려 깎기, 캡슐)의 u 는 +Z 에서 0 이고 +X 쪽으로 늘어 한 바퀴에 1 이다. 이음매(u 0 과 1)에는 원래부터 점이 겹쳐 있다.
//   - 다면체(팔면체, 각진 돌덩이)는 면마다 점이 따로라 구와 같은 경도와 위도로 펼친다. 도형마다의 약속은 각 함수 설명에 있다.
//==============================================================================

//==============================================================================
// 네모 상자. (면마다 꼭짓점을 따로 두어 모서리가 날카로움)
//==============================================================================
/**
 * @param { number } width - X 축 길이.
 * @param { number } height - Y 축 길이.
 * @param { number } depth - Z 축 길이.
 * @returns { object } { positions, normals, indices, uvs } 도형. (면마다 UV 0 ~ 1)
 * @example <caption>바깥선 없는 바닥판</caption>
 * import { MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * const geometry = createBoxGeometry(6, 0.2, 6);
 * builder.addPart(geometry, Matrix4.createTranslation(0, -0.1, 0), "#607050", { hasOutline: false });
 * const arrays = builder.readArrays();
 */
export function createBoxGeometry(width, height, depth) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const halfSizes = [width * 0.5, height * 0.5, depth * 0.5];
	for (let axisIndex = 0; axisIndex < 3; ++axisIndex) {
		for (const sign of [-1, 1]) {
			const firstAxis = (axisIndex + 1) % 3;
			const secondAxis = (axisIndex + 2) % 3;
			const startIndex = geometry.positions.length / 3;
			for (const [firstSign, secondSign] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
				const point = [0, 0, 0];
				point[axisIndex] = halfSizes[axisIndex] * sign;
				point[firstAxis] = halfSizes[firstAxis] * firstSign;
				point[secondAxis] = halfSizes[secondAxis] * secondSign;
				const normal = [0, 0, 0];
				normal[axisIndex] = sign;
				geometry.positions.push(point[0], point[1], point[2]);
				geometry.normals.push(normal[0], normal[1], normal[2]);
				geometry.uvs.push((firstSign + 1) * 0.5, (1 - secondSign) * 0.5);
			}
			// 감는 방향은 노멀 쪽이다. (- 쪽 면은 거꾸로 돈다)
			if (sign > 0) {
				geometry.indices.push(startIndex, startIndex + 1, startIndex + 2, startIndex, startIndex + 2, startIndex + 3);
			}
			else {
				geometry.indices.push(startIndex, startIndex + 2, startIndex + 1, startIndex, startIndex + 3, startIndex + 2);
			}
		}
	}
	return geometry;
}

//==============================================================================
// 모서리가 둥근 상자. (면마다 격자를 깔고 안쪽 상자에서 반지름만큼 밀어냄)
//==============================================================================
/**
 * @param { number } width - X 축 길이.
 * @param { number } height - Y 축 길이.
 * @param { number } depth - Z 축 길이.
 * @param { number } segments 둥근 곳의 마디 수.
 * @param { number } radius - 모서리 반지름. (반 길이보다 크면 그 축은 다 둥글다)
 * @returns { object } { positions, normals, indices, uvs } 도형. (면마다 UV 0 ~ 1, createBoxGeometry 와 같은 펼침)
 *   면이 보는 축 다음 축(X 면은 Y, Y 면은 Z, Z 면은 X)이 u 로 - 쪽이 0, 그다음 축(X 면은 Z, Y 면은 X, Z 면은 Y)이 v 로 + 쪽이 0 이다.
 *   둥근 곳은 둥글리기 전 격자의 자리로 잰다. (반지름이 0 이면 상자와 같은 값, 반 길이가 0 인 축은 0.5)
 * @example <caption>모서리가 둥근 상자</caption>
 * import { MeshBuilder, createRoundedBoxGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createRoundedBoxGeometry(1, 0.6, 0.8, 4, 0.12), Matrix4.createIdentity(), "#e0a060");
 * builder.addPart(createRoundedBoxGeometry(0.3, 0.1, 0.3, 2, 0.04), Matrix4.createTranslation(0, 0.35, 0), "#c04040");
 * const arrays = builder.readArrays();
 */
export function createRoundedBoxGeometry(width, height, depth, segments, radius) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const halfSizes = [width * 0.5, height * 0.5, depth * 0.5];
	const innerSizes = halfSizes.map((halfSize) => {
		return System.Math.max(0, halfSize - radius);
	});
	// 축마다 격자의 자리. (둥근 곳은 마디 수만큼, 가운데 평평한 곳은 한 칸)
	const axisSamples = halfSizes.map((halfSize, axisIndex) => {
		const innerSize = innerSizes[axisIndex];
		const samples = [];
		for (let segmentIndex = 0; segmentIndex <= segments; ++segmentIndex) {
			samples.push(-halfSize + (halfSize - innerSize) * segmentIndex / segments);
		}
		for (let segmentIndex = 0; segmentIndex <= segments; ++segmentIndex) {
			samples.push(innerSize + (halfSize - innerSize) * segmentIndex / segments);
		}
		return samples;
	});
	for (let axisIndex = 0; axisIndex < 3; ++axisIndex) {
		for (const sign of [-1, 1]) {
			const firstAxis = (axisIndex + 1) % 3;
			const secondAxis = (axisIndex + 2) % 3;
			const firstSamples = axisSamples[firstAxis];
			const secondSamples = axisSamples[secondAxis];
			const startIndex = geometry.positions.length / 3;
			for (const secondValue of secondSamples) {
				for (const firstValue of firstSamples) {
					const point = [0, 0, 0];
					point[axisIndex] = halfSizes[axisIndex] * sign;
					point[firstAxis] = firstValue;
					point[secondAxis] = secondValue;
					const inner = point.map((value, valueIndex) => {
						return System.Math.max(-innerSizes[valueIndex], System.Math.min(innerSizes[valueIndex], value));
					});
					const direction = [point[0] - inner[0], point[1] - inner[1], point[2] - inner[2]];
					const length = System.Math.sqrt(direction[0] * direction[0] + direction[1] * direction[1] + direction[2] * direction[2]);
					const normal = length > 0 ? direction.map((value) => {
						return value / length;
					}) : [0, 0, 0];
					if (length <= 0) {
						normal[axisIndex] = sign;
					}
					geometry.positions.push(inner[0] + normal[0] * radius, inner[1] + normal[1] * radius, inner[2] + normal[2] * radius);
					geometry.normals.push(normal[0], normal[1], normal[2]);
					geometry.uvs.push(readBoxFaceCoordinate(firstValue, halfSizes[firstAxis]), 1 - readBoxFaceCoordinate(secondValue, halfSizes[secondAxis]));
				}
			}
			const rowLength = firstSamples.length;
			for (let secondIndex = 0; secondIndex < secondSamples.length - 1; ++secondIndex) {
				for (let firstIndex = 0; firstIndex < rowLength - 1; ++firstIndex) {
					const corner = startIndex + secondIndex * rowLength + firstIndex;
					if (sign > 0) {
						geometry.indices.push(corner, corner + 1, corner + rowLength + 1, corner, corner + rowLength + 1, corner + rowLength);
					}
					else {
						geometry.indices.push(corner, corner + rowLength + 1, corner + 1, corner, corner + rowLength, corner + rowLength + 1);
					}
				}
			}
		}
	}
	return geometry;
}

//==============================================================================
// 원기둥. (위와 아래 반지름이 다르면 깔때기, 위가 0 이면 원뿔, 위아래 뚜껑 포함)
//==============================================================================
/**
 * @param { number } radiusTop - 위 반지름. (0 이면 원뿔)
 * @param { number } radiusBottom - 아래 반지름.
 * @param { number } height - 높이. (가운데가 원점)
 * @param { number } radialSegments - 둘레 마디 수.
 * @returns { object } { positions, normals, indices, uvs } 도형.
 *   옆면: u 는 둘레 각(+Z 가 0, +X 쪽으로 늘어 한 바퀴에 1, 이음매에 점이 겹침), v 는 위 테두리가 0, 아래 테두리가 1 이다.
 *   뚜껑: 원판을 위에서 내려다본 꼴로 펼친다. 가운데가 (0.5, 0.5) 이고 테두리 점은 u = 0.5 + 0.5 cos(각), v = 0.5 - 0.5 sin(각) x 부호(위 1, 아래 -1) 이다.
 * @example <caption>나무 기둥과 원뿔 잎</caption>
 * import { MeshBuilder, createCylinderGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createCylinderGeometry(0.08, 0.1, 0.6, 10), Matrix4.createTranslation(0, 0.3, 0), "#806040");
 * builder.addPart(createCylinderGeometry(0, 0.4, 0.9, 12), Matrix4.createTranslation(0, 1, 0), "#40a050");
 * const arrays = builder.readArrays();
 */
export function createCylinderGeometry(radiusTop, radiusBottom, height, radialSegments) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const halfHeight = height * 0.5;
	const slope = (radiusBottom - radiusTop) / height;
	// 옆면.
	const sideStart = 0;
	for (let segmentIndex = 0; segmentIndex <= radialSegments; ++segmentIndex) {
		const angle = segmentIndex / radialSegments * System.Math.PI * 2;
		const sine = System.Math.sin(angle);
		const cosine = System.Math.cos(angle);
		const normalLength = System.Math.sqrt(1 + slope * slope);
		const u = segmentIndex / radialSegments;
		geometry.positions.push(radiusTop * sine, halfHeight, radiusTop * cosine);
		geometry.normals.push(sine / normalLength, slope / normalLength, cosine / normalLength);
		geometry.uvs.push(u, 0);
		geometry.positions.push(radiusBottom * sine, -halfHeight, radiusBottom * cosine);
		geometry.normals.push(sine / normalLength, slope / normalLength, cosine / normalLength);
		geometry.uvs.push(u, 1);
	}
	for (let segmentIndex = 0; segmentIndex < radialSegments; ++segmentIndex) {
		const top = sideStart + segmentIndex * 2;
		geometry.indices.push(top, top + 1, top + 3, top, top + 3, top + 2);
	}
	// 뚜껑.
	for (const [radius, sign] of [[radiusTop, 1], [radiusBottom, -1]]) {
		if (radius <= 0) {
			continue;
		}
		const centerIndex = geometry.positions.length / 3;
		geometry.positions.push(0, halfHeight * sign, 0);
		geometry.normals.push(0, sign, 0);
		geometry.uvs.push(0.5, 0.5);
		for (let segmentIndex = 0; segmentIndex <= radialSegments; ++segmentIndex) {
			const angle = segmentIndex / radialSegments * System.Math.PI * 2;
			const sine = System.Math.sin(angle);
			const cosine = System.Math.cos(angle);
			geometry.positions.push(radius * sine, halfHeight * sign, radius * cosine);
			geometry.normals.push(0, sign, 0);
			geometry.uvs.push(0.5 + cosine * 0.5, 0.5 - sine * 0.5 * sign);
		}
		for (let segmentIndex = 0; segmentIndex < radialSegments; ++segmentIndex) {
			if (sign > 0) {
				geometry.indices.push(centerIndex, centerIndex + 1 + segmentIndex, centerIndex + 2 + segmentIndex);
			}
			else {
				geometry.indices.push(centerIndex, centerIndex + 2 + segmentIndex, centerIndex + 1 + segmentIndex);
			}
		}
	}
	return geometry;
}

//==============================================================================
// 구. (위에서부터 thetaLength 까지, π/2 면 위쪽 반구)
//==============================================================================
/**
 * @param { number } radius - 반지름.
 * @param { number } widthSegments - 경도 마디 수.
 * @param { number } heightSegments - 위도 마디 수.
 * @param { number } [thetaLength] - 위에서부터 깎을 각. (라디안, 기본 π 면 온 구)
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 경도와 위도로 0 ~ 1)
 * @example <caption>위쪽 반구로 지붕 짓기</caption>
 * import { MeshBuilder, createCylinderGeometry, createSphereGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createCylinderGeometry(0.6, 0.6, 1, 24), Matrix4.createTranslation(0, 0.5, 0), "#e0d0b0");
 * builder.addPart(createSphereGeometry(0.6, 24, 8, Math.PI / 2), Matrix4.createTranslation(0, 1, 0), "#c06050");
 * const arrays = builder.readArrays();
 */
export function createSphereGeometry(radius, widthSegments, heightSegments, thetaLength = System.Math.PI) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	for (let heightIndex = 0; heightIndex <= heightSegments; ++heightIndex) {
		const theta = heightIndex / heightSegments * thetaLength;
		for (let widthIndex = 0; widthIndex <= widthSegments; ++widthIndex) {
			const phi = widthIndex / widthSegments * System.Math.PI * 2;
			const normalX = System.Math.sin(theta) * System.Math.sin(phi);
			const normalY = System.Math.cos(theta);
			const normalZ = System.Math.sin(theta) * System.Math.cos(phi);
			geometry.positions.push(normalX * radius, normalY * radius, normalZ * radius);
			geometry.normals.push(normalX, normalY, normalZ);
			geometry.uvs.push(widthIndex / widthSegments, heightIndex / heightSegments);
		}
	}
	const rowLength = widthSegments + 1;
	for (let heightIndex = 0; heightIndex < heightSegments; ++heightIndex) {
		for (let widthIndex = 0; widthIndex < widthSegments; ++widthIndex) {
			const corner = heightIndex * rowLength + widthIndex;
			geometry.indices.push(corner, corner + rowLength, corner + rowLength + 1, corner, corner + rowLength + 1, corner + 1);
		}
	}
	return geometry;
}

//==============================================================================
// 돌려 깎기. (옆모습의 점 [x, y] 들을 Y 축으로 돌림, 노멀은 옆모습의 기울기로)
//==============================================================================
/**
 * @param { Array<Array<number>> } points 아래에서 위로.
 * @param { number } segments - 둘레 마디 수.
 * @returns { object } { positions, normals, indices, uvs } 도형.
 *   u 는 둘레 각(+Z 가 0, +X 쪽으로 늘어 한 바퀴에 1, 이음매에 점이 겹침), v 는 옆모습 점의 차례로 마지막 점(위)이 0, 첫 점(아래)이 1 이다. (점 사이 길이와 상관없이 고르게)
 * @example <caption>옆모습을 돌려 꽃병 짓기</caption>
 * import { MeshBuilder, createLatheGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * const profile = [[0.001, 0], [0.25, 0.05], [0.3, 0.3], [0.15, 0.6], [0.2, 0.75]];
 * builder.addPart(createLatheGeometry(profile, 20), Matrix4.createIdentity(), "#5080c0");
 * const arrays = builder.readArrays();
 */
export function createLatheGeometry(points, segments) {
	const lastIndex = System.Math.max(1, points.length - 1);
	const profileValues = points.map((point, pointIndex) => {
		return 1 - pointIndex / lastIndex;
	});
	return buildLatheGeometry(points, segments, profileValues);
}

//==============================================================================
// 돌려 깎기를 옆모습 점마다의 v 와 함께 짓기. (createLatheGeometry, createCapsuleGeometry 가 같이 씀)
//==============================================================================
/**
 * @param { Array<Array<number>> } points 옆모습의 점 [x, y] 들. (아래에서 위로)
 * @param { number } segments - 둘레 마디 수.
 * @param { Array<number> } profileValues 옆모습 점마다의 v. (points 와 같은 길이)
 * @returns { object } { positions, normals, indices, uvs } 도형.
 */
function buildLatheGeometry(points, segments, profileValues) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const profileNormals = points.map((point, pointIndex) => {
		const previous = points[System.Math.max(0, pointIndex - 1)];
		const next = points[System.Math.min(points.length - 1, pointIndex + 1)];
		const tangentX = next[0] - previous[0];
		const tangentY = next[1] - previous[1];
		const length = System.Math.sqrt(tangentX * tangentX + tangentY * tangentY);
		if (length <= 0) {
			return [1, 0];
		}
		return [tangentY / length, -tangentX / length];
	});
	for (let segmentIndex = 0; segmentIndex <= segments; ++segmentIndex) {
		const phi = segmentIndex / segments * System.Math.PI * 2;
		const sine = System.Math.sin(phi);
		const cosine = System.Math.cos(phi);
		for (let pointIndex = 0; pointIndex < points.length; ++pointIndex) {
			const point = points[pointIndex];
			const profileNormal = profileNormals[pointIndex];
			geometry.positions.push(point[0] * sine, point[1], point[0] * cosine);
			geometry.normals.push(profileNormal[0] * sine, profileNormal[1], profileNormal[0] * cosine);
			geometry.uvs.push(segmentIndex / segments, profileValues[pointIndex]);
		}
	}
	const rowLength = points.length;
	for (let segmentIndex = 0; segmentIndex < segments; ++segmentIndex) {
		for (let pointIndex = 0; pointIndex < rowLength - 1; ++pointIndex) {
			const corner = segmentIndex * rowLength + pointIndex;
			geometry.indices.push(corner, corner + rowLength, corner + rowLength + 1, corner, corner + rowLength + 1, corner + 1);
		}
	}
	return geometry;
}

//==============================================================================
// 캡슐. (가운데 길이 length 의 원기둥 위아래에 반구, 전체 높이는 length + 반지름 둘)
//==============================================================================
/**
 * @param { number } radius - 반지름.
 * @param { number } length - 가운데 원기둥의 길이. (반구는 빼고)
 * @param { number } capSegments - 반구 하나의 위도 마디 수.
 * @param { number } radialSegments - 둘레 마디 수.
 * @returns { object } { positions, normals, indices, uvs } 도형.
 *   u 는 둘레 각(+Z 가 0, +X 쪽으로 늘어 한 바퀴에 1, 이음매에 점이 겹침), v 는 옆모습을 따라 잰 길이의 몫으로 위 끝이 0, 아래 끝이 1 이다.
 *   (반구와 가운데 원기둥의 텍스처 밀도가 같다, 길이가 모두 0 이면 v 0)
 * @example <caption>눕힌 캡슐</caption>
 * import { MeshBuilder, createCapsuleGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createCapsuleGeometry(0.2, 0.8, 6, 16), Matrix4.createRotationZ(Math.PI / 2), "#a0d0f0");
 * builder.addPart(createCapsuleGeometry(0.1, 0.3, 4, 12), Matrix4.createTranslation(0, 0.4, 0), "#80b0d0");
 * const arrays = builder.readArrays();
 */
export function createCapsuleGeometry(radius, length, capSegments, radialSegments) {
	const points = [];
	const halfLength = length * 0.5;
	for (let segmentIndex = 0; segmentIndex <= capSegments; ++segmentIndex) {
		const angle = -System.Math.PI * 0.5 + segmentIndex / capSegments * System.Math.PI * 0.5;
		points.push([System.Math.cos(angle) * radius, -halfLength + System.Math.sin(angle) * radius]);
	}
	for (let segmentIndex = 0; segmentIndex <= capSegments; ++segmentIndex) {
		const angle = segmentIndex / capSegments * System.Math.PI * 0.5;
		points.push([System.Math.cos(angle) * radius, halfLength + System.Math.sin(angle) * radius]);
	}
	// 옆모습을 따라 잰 길이. (아래 끝에서부터)
	const profileLengths = [0];
	for (let pointIndex = 1; pointIndex < points.length; ++pointIndex) {
		const deltaX = points[pointIndex][0] - points[pointIndex - 1][0];
		const deltaY = points[pointIndex][1] - points[pointIndex - 1][1];
		profileLengths.push(profileLengths[pointIndex - 1] + System.Math.sqrt(deltaX * deltaX + deltaY * deltaY));
	}
	const totalLength = profileLengths[profileLengths.length - 1];
	const profileValues = profileLengths.map((profileLength) => {
		return totalLength > 0 ? 1 - profileLength / totalLength : 0;
	});
	return buildLatheGeometry(points, radialSegments, profileValues);
}

//==============================================================================
// 고리. (XY 평면에 누운 고리, arc 만큼만)
//==============================================================================
/**
 * @param { number } radius 고리의 반지름.
 * @param { number } tube 관의 반지름.
 * @param { number } radialSegments 관을 도는 마디.
 * @param { number } tubularSegments 고리를 도는 마디.
 * @param { number } [arc] - 고리를 도는 각. (라디안, 기본 2π)
 * @returns { object } { positions, normals, indices, uvs } 도형.
 *   u 는 고리를 도는 몫으로 +X 가 0 이고 +Y 쪽으로 늘어 arc 끝에서 1 이다. (arc 가 2π 보다 작아도 0 ~ 1 을 다 쓴다)
 *   v 는 관을 도는 몫으로 관의 바깥 둘레가 1 이고 +Z 쪽으로 돌며 줄어 한 바퀴에 0 이다. 두 이음매 모두 점이 겹쳐 있다.
 * @example <caption>바닥에 눕힌 반쪽 고리</caption>
 * import { MeshBuilder, createTorusGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createTorusGeometry(0.5, 0.08, 8, 24, Math.PI), Matrix4.createRotationX(-Math.PI / 2), "#f0d060");
 * builder.addPart(createTorusGeometry(0.3, 0.05, 8, 20), Matrix4.createTranslation(0, 0.5, 0), "#e0b040");
 * const arrays = builder.readArrays();
 */
export function createTorusGeometry(radius, tube, radialSegments, tubularSegments, arc = System.Math.PI * 2) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	for (let radialIndex = 0; radialIndex <= radialSegments; ++radialIndex) {
		const tubeAngle = radialIndex / radialSegments * System.Math.PI * 2;
		for (let tubularIndex = 0; tubularIndex <= tubularSegments; ++tubularIndex) {
			const ringAngle = tubularIndex / tubularSegments * arc;
			const centerX = radius * System.Math.cos(ringAngle);
			const centerY = radius * System.Math.sin(ringAngle);
			const normalX = System.Math.cos(tubeAngle) * System.Math.cos(ringAngle);
			const normalY = System.Math.cos(tubeAngle) * System.Math.sin(ringAngle);
			const normalZ = System.Math.sin(tubeAngle);
			geometry.positions.push(centerX + normalX * tube, centerY + normalY * tube, normalZ * tube);
			geometry.normals.push(normalX, normalY, normalZ);
			geometry.uvs.push(tubularIndex / tubularSegments, 1 - radialIndex / radialSegments);
		}
	}
	const rowLength = tubularSegments + 1;
	for (let radialIndex = 0; radialIndex < radialSegments; ++radialIndex) {
		for (let tubularIndex = 0; tubularIndex < tubularSegments; ++tubularIndex) {
			const corner = radialIndex * rowLength + tubularIndex;
			geometry.indices.push(corner, corner + rowLength + 1, corner + rowLength, corner, corner + 1, corner + rowLength + 1);
		}
	}
	return geometry;
}

//==============================================================================
// 평평한 면 하나 담기. (점은 면마다 따로 두고, UV 는 면 위에서 잰 실제 길이라 1 이 길이 1 이다)
//   - 밖에서 바로 선 채 본 꼴로 펼친다. u 는 오른쪽, v 는 아래쪽이고 면을 두르는 네모의 왼쪽 위가 (0, 0) 이다.
//     윗면은 u 가 +X, v 가 +Z 이고 밑면은 u 가 +X, v 가 -Z 다. (씬의 plane 과 같은 쪽)
//   - 세모는 노멀 쪽으로 감고, 넓이가 없는 세모는 뺀다.
//==============================================================================
/**
 * @param { object } geometry - 담을 도형.
 * @param { Array<Array<number>> } corners - 면의 점 [x, y, z] 들.
 * @param { Array<number> } triangles - 세모마다 점 번호 셋. (감는 방향은 상관없다)
 * @param { Array<number> } normal - 면의 단위 노멀.
 */
function pushFlatFace(geometry, corners, triangles, normal) {
	const horizontal = System.Math.sqrt(normal[0] * normal[0] + normal[2] * normal[2]);
	const right = horizontal > 1e-9 ? [normal[2] / horizontal, 0, -normal[0] / horizontal] : [1, 0, 0];
	// 아래쪽은 오른쪽과 노멀의 외적이다.
	const down = [right[1] * normal[2] - right[2] * normal[1], right[2] * normal[0] - right[0] * normal[2], right[0] * normal[1] - right[1] * normal[0]];
	const readLength = (corner, axis) => corner[0] * axis[0] + corner[1] * axis[1] + corner[2] * axis[2];
	let left = System.Infinity;
	let top = System.Infinity;
	for (const corner of corners) {
		left = System.Math.min(left, readLength(corner, right));
		top = System.Math.min(top, readLength(corner, down));
	}
	const startIndex = geometry.positions.length / 3;
	for (const corner of corners) {
		geometry.positions.push(corner[0], corner[1], corner[2]);
		geometry.normals.push(normal[0], normal[1], normal[2]);
		geometry.uvs.push(readLength(corner, right) - left, readLength(corner, down) - top);
	}
	for (let index = 0; index < triangles.length; index += 3) {
		const [first, second, third] = [corners[triangles[index]], corners[triangles[index + 1]], corners[triangles[index + 2]]];
		const [x, y, z] = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
		const [otherX, otherY, otherZ] = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
		const facing = (y * otherZ - z * otherY) * normal[0] + (z * otherX - x * otherZ) * normal[1] + (x * otherY - y * otherX) * normal[2];
		if (facing > 0) {
			geometry.indices.push(startIndex + triangles[index], startIndex + triangles[index + 1], startIndex + triangles[index + 2]);
		}
		else if (facing < 0) {
			geometry.indices.push(startIndex + triangles[index], startIndex + triangles[index + 2], startIndex + triangles[index + 1]);
		}
	}
}

//==============================================================================
// 쐐기. (경사로, 앞(+Z)의 바닥에서 뒤(-Z)의 꼭대기로 오른다)
//==============================================================================
/**
 * @param { number } width - X 축 길이.
 * @param { number } height - Y 축 길이.
 * @param { number } depth - Z 축 길이.
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 면마다 왼쪽 위가 0 이고 실제 길이로 는다)
 * @example <caption>올라가는 경사로</caption>
 * import { MeshBuilder, createWedgeGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createWedgeGeometry(2, 1, 4), Matrix4.createTranslation(0, 0.5, 0), "#a0a0a0");
 * console.log(builder.getIndexCount() / 3);
 */
export function createWedgeGeometry(width, height, depth) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const [x, y, z] = [width * 0.5, height * 0.5, depth * 0.5];
	const slopeLength = System.Math.sqrt(height * height + depth * depth);
	const quad = [0, 1, 2, 0, 2, 3];
	pushFlatFace(geometry, [[-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, -z]], quad, [0, depth / slopeLength, height / slopeLength]);
	pushFlatFace(geometry, [[-x, y, -z], [x, y, -z], [x, -y, -z], [-x, -y, -z]], quad, [0, 0, -1]);
	pushFlatFace(geometry, [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], quad, [0, -1, 0]);
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, [[x * sign, y, -z], [x * sign, -y, -z], [x * sign, -y, z]], [0, 1, 2], [sign, 0, 0]);
	}
	return geometry;
}

//==============================================================================
// 삼각기둥. (박공지붕, 마루가 Z 축을 따라 놓인다)
//==============================================================================
/**
 * @param { number } width - X 축 길이. (바닥의 폭)
 * @param { number } height - Y 축 길이. (바닥에서 마루까지)
 * @param { number } depth - Z 축 길이. (마루의 길이)
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 면마다 왼쪽 위가 0 이고 실제 길이로 는다, 지붕면의 v 는 비탈을 따라 잰 길이)
 * @example <caption>상자 위에 박공지붕</caption>
 * import { MeshBuilder, createBoxGeometry, createPrismGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(4, 2.5, 6), Matrix4.createTranslation(0, 1.25, 0), "#e0d0b0");
 * builder.addPart(createPrismGeometry(4.6, 1.6, 6.6), Matrix4.createTranslation(0, 3.3, 0), "#a04030");
 * console.log(builder.getIndexCount() / 3);
 */
export function createPrismGeometry(width, height, depth) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const [x, y, z] = [width * 0.5, height * 0.5, depth * 0.5];
	const slopeLength = System.Math.sqrt(height * height + x * x);
	const quad = [0, 1, 2, 0, 2, 3];
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, [[0, y, -z], [0, y, z], [x * sign, -y, z], [x * sign, -y, -z]], quad, [height / slopeLength * sign, x / slopeLength, 0]);
	}
	pushFlatFace(geometry, [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], quad, [0, -1, 0]);
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, [[0, y, z * sign], [-x, -y, z * sign], [x, -y, z * sign]], [0, 1, 2], [0, 0, sign]);
	}
	return geometry;
}

//==============================================================================
// 피라미드. (모임지붕, 바닥이 네모이고 꼭대기가 가운데)
//==============================================================================
/**
 * @param { number } width - X 축 길이.
 * @param { number } height - Y 축 길이.
 * @param { number } depth - Z 축 길이.
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 면마다 왼쪽 위가 0 이고 실제 길이로 는다, 옆면의 v 는 비탈을 따라 잰 길이)
 * @example <caption>모임지붕을 얹은 탑</caption>
 * import { MeshBuilder, createBoxGeometry, createPyramidGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(2, 5, 2), Matrix4.createTranslation(0, 2.5, 0), "#c0b8a8");
 * builder.addPart(createPyramidGeometry(2.6, 1.8, 2.6), Matrix4.createTranslation(0, 5.9, 0), "#405070");
 * console.log(builder.getIndexCount() / 3);
 */
export function createPyramidGeometry(width, height, depth) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const [x, y, z] = [width * 0.5, height * 0.5, depth * 0.5];
	const sideLength = System.Math.sqrt(height * height + x * x);
	const frontLength = System.Math.sqrt(height * height + z * z);
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, [[0, y, 0], [x * sign, -y, -z], [x * sign, -y, z]], [0, 1, 2], [height / sideLength * sign, x / sideLength, 0]);
	}
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, [[0, y, 0], [-x, -y, z * sign], [x, -y, z * sign]], [0, 1, 2], [0, z / frontLength, height / frontLength * sign]);
	}
	pushFlatFace(geometry, [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], [0, 1, 2, 0, 2, 3], [0, -1, 0]);
	return geometry;
}

//==============================================================================
// 계단. (앞(+Z)의 바닥에서 뒤(-Z)의 꼭대기로 오르고 속이 찬 덩어리, 마지막 디딤면이 꼭대기)
//==============================================================================
/**
 * @param { number } width - X 축 길이. (디딤면의 폭)
 * @param { number } height - Y 축 길이. (단 하나의 높이는 height / stepCount)
 * @param { number } depth - Z 축 길이. (디딤면 하나의 깊이는 depth / stepCount)
 * @param { number } stepCount - 단 수. (1 이상의 정수)
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 면마다 왼쪽 위가 0 이고 실제 길이로 는다)
 * @example <caption>한 단이 20 센티미터인 계단</caption>
 * import { MeshBuilder, createStairsGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createStairsGeometry(1.5, 2, 3, 10), Matrix4.createTranslation(0, 1, 0), "#b0a898");
 * console.log(builder.getIndexCount() / 3);
 */
export function createStairsGeometry(width, height, depth, stepCount) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const [x, y, z] = [width * 0.5, height * 0.5, depth * 0.5];
	const quad = [0, 1, 2, 0, 2, 3];
	const readHeight = (step) => -y + height * step / stepCount;
	const readDepth = (step) => z - depth * step / stepCount;
	// 옆에서 본 꼴. (뒤 바닥에서 부채꼴로 나눈다, 계단의 모든 점이 거기서 보이고 이웃한 면과 점을 나눠 써 틈이 없다)
	const profile = [[-y, -z], [-y, z]];
	for (let step = 0; step < stepCount; ++step) {
		pushFlatFace(geometry, [[-x, readHeight(step + 1), readDepth(step)], [-x, readHeight(step), readDepth(step)], [x, readHeight(step), readDepth(step)], [x, readHeight(step + 1), readDepth(step)]], quad, [0, 0, 1]);
		pushFlatFace(geometry, [[-x, readHeight(step + 1), readDepth(step + 1)], [-x, readHeight(step + 1), readDepth(step)], [x, readHeight(step + 1), readDepth(step)], [x, readHeight(step + 1), readDepth(step + 1)]], quad, [0, 1, 0]);
		profile.push([readHeight(step + 1), readDepth(step)], [readHeight(step + 1), readDepth(step + 1)]);
	}
	pushFlatFace(geometry, [[-x, y, -z], [x, y, -z], [x, -y, -z], [-x, -y, -z]], quad, [0, 0, -1]);
	pushFlatFace(geometry, [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], quad, [0, -1, 0]);
	const fan = [];
	for (let index = 1; index + 1 < profile.length; ++index) {
		fan.push(0, index, index + 1);
	}
	for (const sign of [-1, 1]) {
		pushFlatFace(geometry, profile.map(([pointY, pointZ]) => [x * sign, pointY, pointZ]), fan, [sign, 0, 0]);
	}
	return geometry;
}

//==============================================================================
// 문이나 창이 뚫린 벽. (벽은 XY 평면에 서고 뚫린 자리는 가로의 가운데, 위를 아치로 둥글릴 수 있다)
//==============================================================================
/**
 * @param { number } width - 벽의 X 축 길이.
 * @param { number } height - 벽의 Y 축 길이.
 * @param { number } depth - 벽의 두께. (Z 축)
 * @param { number } openingWidth - 뚫린 자리의 폭. (벽보다 넓으면 벽의 폭)
 * @param { number } openingHeight - 뚫린 자리의 높이. (아치의 꼭대기까지, 벽을 넘으면 벽의 위까지)
 * @param { number } [openingBottom] - 벽의 밑에서 뚫린 자리까지. (기본 0 이면 문, 0 보다 크면 창)
 * @param { number } [archHeight] - 뚫린 자리의 위쪽 가운데 아치인 높이. (기본 0 이면 네모, openingWidth / 2 면 반원, 뚫린 높이를 넘지 않는다)
 * @param { number } [archSegments] - 아치의 마디 수. (기본 12)
 * @returns { object } { positions, normals, indices, uvs } 도형. (UV 는 면마다 왼쪽 위가 0 이고 실제 길이로 는다, 아치 안쪽의 v 는 왼쪽부터 호를 따라 잰 길이)
 * @example <caption>문 하나와 아치 창 하나</caption>
 * import { MeshBuilder, createDoorwayGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createDoorwayGeometry(3, 2.6, 0.2, 1, 2.1), Matrix4.createTranslation(0, 1.3, 0), "#d8d0c0");
 * builder.addPart(createDoorwayGeometry(3, 2.6, 0.2, 1.2, 1.4, 0.8, 0.6, 16), Matrix4.createTranslation(3, 1.3, 0), "#d8d0c0");
 * console.log(builder.getIndexCount() / 3);
 */
export function createDoorwayGeometry(width, height, depth, openingWidth, openingHeight, openingBottom = 0, archHeight = 0, archSegments = 12) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const [x, y, z] = [width * 0.5, height * 0.5, depth * 0.5];
	const quad = [0, 1, 2, 0, 2, 3];
	const side = System.Math.min(System.Math.max(openingWidth, 0), width) * 0.5;
	const bottom = -y + System.Math.min(System.Math.max(openingBottom, 0), height);
	const top = System.Math.min(bottom + System.Math.max(openingHeight, 0), y);
	const arch = System.Math.min(System.Math.max(archHeight, 0), top - bottom);
	const spring = top - arch; // 아치가 시작하는 높이.
	// 뚫린 자리의 위쪽 테두리. (왼쪽부터)
	const rim = [{ x: -side, y: spring, angle: System.Math.PI }];
	if (arch > 0) {
		for (let segmentIndex = 1; segmentIndex < archSegments; ++segmentIndex) {
			const angle = System.Math.PI * (1 - segmentIndex / archSegments);
			rim.push({ x: System.Math.cos(angle) * side, y: spring + System.Math.sin(angle) * arch, angle: angle });
		}
	}
	rim.push({ x: side, y: spring, angle: 0 });
	// 앞과 뒤. (0 ~ 3 은 벽의 네 귀, 4 와 5 는 뚫린 자리의 밑, 6 부터 위쪽 테두리. 이웃한 면과 점을 나눠 써 틈이 없다)
	const middle = System.Math.floor(rim.length / 2);
	const faceTriangles = [0, 4, 6, 0, 6, 3, 1, 2, 5 + rim.length, 1, 5 + rim.length, 5];
	if (bottom > -y) {
		faceTriangles.push(0, 1, 5, 0, 5, 4);
	}
	for (let index = 0; index + 1 < rim.length; ++index) {
		faceTriangles.push(index < middle ? 3 : 2, 6 + index, 7 + index);
	}
	faceTriangles.push(3, 6 + middle, 2);
	for (const sign of [-1, 1]) {
		const corners = [[-x, -y], [x, -y], [x, y], [-x, y], [-side, bottom], [side, bottom], ...rim.map((point) => [point.x, point.y])];
		pushFlatFace(geometry, corners.map(([pointX, pointY]) => [pointX, pointY, z * sign]), faceTriangles, [0, 0, sign]);
	}
	// 벽의 양옆과 위와 밑. (뚫린 자리가 벽의 옆이나 위까지 닿으면 그 자리는 막 없이 트인다)
	const isSideOpen = side >= x;
	const isTopOpen = !(arch > 0) && top >= y;
	for (const sign of [-1, 1]) {
		for (const [upper, lower] of isSideOpen ? [[y, spring], [bottom, -y]] : [[y, -y]]) {
			pushFlatFace(geometry, [[x * sign, upper, -z], [x * sign, upper, z], [x * sign, lower, z], [x * sign, lower, -z]], quad, [sign, 0, 0]);
		}
	}
	for (const [left, right] of isTopOpen ? [[-x, -side], [side, x]] : [[-x, x]]) {
		pushFlatFace(geometry, [[left, y, -z], [left, y, z], [right, y, z], [right, y, -z]], quad, [0, 1, 0]);
	}
	if (bottom > -y) {
		pushFlatFace(geometry, [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], quad, [0, -1, 0]);
		pushFlatFace(geometry, [[-side, bottom, -z], [-side, bottom, z], [side, bottom, z], [side, bottom, -z]], quad, [0, 1, 0]);
	}
	else {
		pushFlatFace(geometry, [[-x, -y, -z], [-side, -y, -z], [-side, -y, z], [-x, -y, z]], quad, [0, -1, 0]);
		pushFlatFace(geometry, [[side, -y, -z], [x, -y, -z], [x, -y, z], [side, -y, z]], quad, [0, -1, 0]);
	}
	// 뚫린 자리의 양옆.
	for (const sign of isSideOpen ? [] : [-1, 1]) {
		pushFlatFace(geometry, [[side * sign, spring, -z], [side * sign, spring, z], [side * sign, bottom, z], [side * sign, bottom, -z]], quad, [-sign, 0, 0]);
	}
	// 뚫린 자리의 위. (네모면 평평한 면, 아치면 호를 따라 매끈한 노멀)
	if (!(arch > 0)) {
		if (!isTopOpen) {
			pushFlatFace(geometry, [[-side, top, -z], [side, top, -z], [side, top, z], [-side, top, z]], quad, [0, -1, 0]);
		}
		return geometry;
	}
	const startIndex = geometry.positions.length / 3;
	let length = 0;
	rim.forEach((point, index) => {
		if (index > 0) {
			const [deltaX, deltaY] = [point.x - rim[index - 1].x, point.y - rim[index - 1].y];
			length += System.Math.sqrt(deltaX * deltaX + deltaY * deltaY);
		}
		// 타원의 안쪽 노멀.
		const [normalX, normalY] = index === 0 ? [1, 0] : index === rim.length - 1 ? [-1, 0] : [-System.Math.cos(point.angle) * arch, -System.Math.sin(point.angle) * side];
		const normalLength = System.Math.sqrt(normalX * normalX + normalY * normalY);
		for (const [pointZ, u] of [[z, 0], [-z, depth]]) {
			geometry.positions.push(point.x, point.y, pointZ);
			geometry.normals.push(normalLength > 0 ? normalX / normalLength : 0, normalLength > 0 ? normalY / normalLength : -1, 0);
			geometry.uvs.push(u, length);
		}
	});
	for (let index = 0; index + 1 < rim.length; ++index) {
		const corner = startIndex + index * 2;
		geometry.indices.push(corner, corner + 1, corner + 3, corner, corner + 3, corner + 2);
	}
	return geometry;
}

//==============================================================================
// 팔면체. (면마다 꼭짓점을 따로 두어 각진 결정)
//==============================================================================
/**
 * @param { number } radius - 가운데에서 꼭짓점까지.
 * @returns { object } { positions, normals, indices, uvs } 도형.
 *   꼭짓점 방향을 구처럼 펼친다. (readFaceSphereUvs, 같은 그림을 createSphereGeometry 와 같은 자리에 붙임)
 *   u 는 경도로 +Z 가 0 이고 +X 쪽으로 늘어 한 바퀴에 1, v 는 위 꼭짓점이 0, 아래 꼭짓점이 1 이다.
 *   위아래 꼭짓점은 경도가 없어 면 가운데의 경도를 쓴다. 면 경계가 이음매(+Z 쪽 반 평면)에 놓여 면은 이음매를 걸치지 않고, u 는 모두 0 ~ 1 이다.
 * @example <caption>빛나는 결정</caption>
 * import { MeshBuilder, createOctahedronGeometry, createCylinderGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createOctahedronGeometry(0.4), Matrix4.createScale(0.6, 1.4, 0.6), "#80e0ff", { glow: 0.8 });
 * builder.addPart(createCylinderGeometry(0.3, 0.35, 0.15, 8), Matrix4.createTranslation(0, -0.6, 0), "#605870");
 * const arrays = builder.readArrays();
 */
export function createOctahedronGeometry(radius) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	for (const signX of [-1, 1]) {
		for (const signY of [-1, 1]) {
			for (const signZ of [-1, 1]) {
				const corners = [[radius * signX, 0, 0], [0, radius * signY, 0], [0, 0, radius * signZ]];
				const normalLength = System.Math.sqrt(3);
				const startIndex = geometry.positions.length / 3;
				for (const corner of corners) {
					geometry.positions.push(corner[0], corner[1], corner[2]);
					geometry.normals.push(signX / normalLength, signY / normalLength, signZ / normalLength);
				}
				for (const uv of readFaceSphereUvs(corners)) {
					geometry.uvs.push(uv[0], uv[1]);
				}
				if (signX * signY * signZ > 0) {
					geometry.indices.push(startIndex, startIndex + 1, startIndex + 2);
				}
				else {
					geometry.indices.push(startIndex, startIndex + 2, startIndex + 1);
				}
			}
		}
	}
	return geometry;
}

//==============================================================================
// 각진 돌덩이. (이십면체의 꼭짓점 열둘을 저마다 늘이고 줄여, 면마다 꼭짓점을 따로 둔 깎은 돌)
//==============================================================================
/**
 * @param { number } radius - 기준 반지름.
 * @param { Array<number> } vertexScales 꼭짓점 열둘의 반지름 배. (모자라면 처음부터 되풀이)
 * @param { Array<number> } axisScale [x, y, z] 배.
 * @returns { object } { positions, normals, indices, uvs }
 *   늘이고 줄이기 전 이십면체의 꼭짓점 방향을 구처럼 펼친다. (readFaceSphereUvs, createOctahedronGeometry 와 같은 약속, vertexScales, axisScale 이 바뀌어도 UV 는 같다)
 *   u 는 경도로 +Z 가 0 이고 +X 쪽으로 늘어 한 바퀴에 1, v 는 위가 0, 아래가 1 이다.
 *   이음매(+Z 쪽 반 평면)를 걸치는 면은 0.5 보다 작은 u 에 1 을 더해 그림을 거꾸로 가로지르지 않게 한다. 극을 모서리에 둔 위아래 두 면은 u 가 1 을 넘어 1.25 까지 간다.
 *   (텍스처 반복이 기본이라 이어진다, 점을 나누지 않아 면 수와 바깥선이 그대로)
 * @example <caption>납작하고 울퉁불퉁한 돌</caption>
 * import { MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * const vertexScales = [1, 0.85, 1.1, 0.9, 1.05, 0.8, 1, 0.95, 1.15, 0.9, 1, 0.85];
 * builder.addPart(createFacetedChunkGeometry(0.5, vertexScales, [1.2, 0.6, 1]), Matrix4.createIdentity(), "#908878");
 * const arrays = builder.readArrays();
 */
export function createFacetedChunkGeometry(radius, vertexScales, axisScale) {
	const geometry = { positions: [], normals: [], indices: [], uvs: [] };
	const golden = (1 + System.Math.sqrt(5)) / 2;
	const baseCorners = [[-1, golden, 0], [1, golden, 0], [-1, -golden, 0], [1, -golden, 0], [0, -1, golden], [0, 1, golden], [0, -1, -golden], [0, 1, -golden], [golden, 0, -1], [golden, 0, 1], [-golden, 0, -1], [-golden, 0, 1]];
	const faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
	const scaleCount = vertexScales.length;
	const corners = baseCorners.map((corner, cornerIndex) => {
		const length = System.Math.sqrt(corner[0] * corner[0] + corner[1] * corner[1] + corner[2] * corner[2]);
		const vertexScale = scaleCount > 0 ? vertexScales[cornerIndex % scaleCount] : 1;
		const scale = radius * vertexScale / length;
		return [corner[0] * scale * axisScale[0], corner[1] * scale * axisScale[1], corner[2] * scale * axisScale[2]];
	});
	for (const face of faces) {
		const first = corners[face[0]];
		let second = corners[face[1]];
		let third = corners[face[2]];
		const faceCorners = [baseCorners[face[0]], baseCorners[face[1]], baseCorners[face[2]]];
		const edgeA = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
		const edgeB = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
		let normal = [edgeA[1] * edgeB[2] - edgeA[2] * edgeB[1], edgeA[2] * edgeB[0] - edgeA[0] * edgeB[2], edgeA[0] * edgeB[1] - edgeA[1] * edgeB[0]];
		const centroid = [first[0] + second[0] + third[0], first[1] + second[1] + third[1], first[2] + second[2] + third[2]];
		// 바깥을 보게 차례를 맞춘다.
		if (normal[0] * centroid[0] + normal[1] * centroid[1] + normal[2] * centroid[2] < 0) {
			const swapped = second;
			second = third;
			third = swapped;
			faceCorners.push(faceCorners.splice(1, 1)[0]);
			normal = [-normal[0], -normal[1], -normal[2]];
		}
		const normalLength = System.Math.max(0.000001, System.Math.sqrt(normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]));
		const startIndex = geometry.positions.length / 3;
		for (const corner of [first, second, third]) {
			geometry.positions.push(corner[0], corner[1], corner[2]);
			geometry.normals.push(normal[0] / normalLength, normal[1] / normalLength, normal[2] / normalLength);
		}
		for (const uv of readFaceSphereUvs(faceCorners)) {
			geometry.uvs.push(uv[0], uv[1]);
		}
		geometry.indices.push(startIndex, startIndex + 1, startIndex + 2);
	}
	return geometry;
}

//==============================================================================
// 상자 면 위 한 축의 자리를 0 ~ 1 로. (- 쪽 끝이 0, + 쪽 끝이 1, 반 길이가 0 이면 0.5)
//==============================================================================
/**
 * @param { number } value - 그 축의 자리.
 * @param { number } halfSize - 그 축의 반 길이.
 * @returns { number } 0 ~ 1.
 */
function readBoxFaceCoordinate(value, halfSize) {
	if (halfSize > 0) {
		return (value + halfSize) / (halfSize * 2);
	}
	else {
		return 0.5;
	}
}

//==============================================================================
// 방향의 경도 몫. (Y 축을 도는 각, +Z 가 0 이고 +X 쪽으로 늘어 0 ~ 1, createSphereGeometry 의 u 와 같은 자리)
//==============================================================================
/**
 * @param { Array<number> } direction - [x, y, z]
 * @returns { number } 0 ~ 1.
 */
function readLongitude(direction) {
	const longitude = System.Math.atan2(direction[0], direction[2]) / (System.Math.PI * 2);
	if (longitude < 0) {
		return longitude + 1;
	}
	else {
		return longitude;
	}
}

//==============================================================================
// 다면체 면 하나의 텍스처 좌표. (세 꼭짓점 방향을 구처럼 경도와 위도로 펼침, 면마다 점이 따로인 도형용)
//   - u 는 readLongitude, v 는 위에서 잰 각의 몫이다. (위 0, 아래 1, createSphereGeometry 와 같음)
//   - 극(Y 축 위)에 놓인 꼭짓점은 경도가 없으니 면 무게 중심의 경도를 쓴다.
//   - 면의 u 폭이 0.5 를 넘으면 이음매를 걸친 것이다. 0.5 보다 작은 u 에 1 을 더해 면이 그림을 거꾸로 가로지르지 않게 한다. (그 면의 u 는 1 을 넘는다)
//==============================================================================
/**
 * @param { Array<Array<number>> } corners - 면의 세 꼭짓점 [x, y, z]. (가운데가 원점, 길이는 상관없음)
 * @returns { Array<Array<number>> } 꼭짓점마다 [u, v].
 */
function readFaceSphereUvs(corners) {
	const centroid = [corners[0][0] + corners[1][0] + corners[2][0], corners[0][1] + corners[1][1] + corners[2][1], corners[0][2] + corners[1][2] + corners[2][2]];
	const centroidLongitude = readLongitude(centroid);
	const uvs = corners.map((corner) => {
		const horizontalLength = System.Math.sqrt(corner[0] * corner[0] + corner[2] * corner[2]);
		const length = System.Math.sqrt(horizontalLength * horizontalLength + corner[1] * corner[1]);
		const u = horizontalLength <= length * 1e-9 ? centroidLongitude : readLongitude(corner);
		return [u, System.Math.atan2(horizontalLength, corner[1]) / System.Math.PI];
	});
	const minimum = System.Math.min(uvs[0][0], uvs[1][0], uvs[2][0]);
	const maximum = System.Math.max(uvs[0][0], uvs[1][0], uvs[2][0]);
	if (maximum - minimum > 0.5) {
		for (const uv of uvs) {
			if (uv[0] < 0.5) {
				uv[0] += 1;
			}
		}
	}
	return uvs;
}

//==============================================================================
// 구면 노멀 섞기. (꼭짓점 노멀을 중심에서 꼭짓점 쪽 단위 벡터와 섞어, 툰 얼굴과 머리카락의 그늘 경계를 구 하나의 경계처럼 매끈하게)
//
// 툰 얼굴과 머리카락은 코, 입, 머리 다발의 잔 굴곡이 그늘 경계에 그대로 찍혀 얼룩진다. 노멀을 둥근 공의 노멀 쪽으로 섞으면 그늘이 한 줄로 흐른다.
//   정석: 손그림 툰의 부위별 노멀 손질. 길티기어 Xrd(GDC 2015, "we modified the normals on every major feature of the model"), 붕괴3rd(Unite Tokyo 2018 26 쪽, "Facial shading tweak").
//   예제 toonshading 의 computeSphereNormals 를 그대로 옮겼다. 결과 = normalize(원래 노멀 x (1 - blend) + 구 노멀 x blend), 구 노멀 = normalize(꼭짓점 자리 - center).
//   - blend 는 0 ~ 1 로 자른다. 0 이면 원래 노멀을 그대로 베끼고(normals 가 없으면 구 노멀), 1 이면 구 노멀이다.
//   - normals 가 null 이거나 positions 보다 짧으면 구 노멀만 쓴다. (예제와 같음)
//   - 길이가 0 에 가까운 벡터(중심과 겹친 꼭짓점, 반대인 두 노멀의 반반)는 [0, 1, 0] 으로 둔다. (예제와 같음)
//   - positions, normals, center 는 같은 좌표여야 한다. (MeshBuilder 의 부위면 짓는 좌표, GLB 면 모형 좌표, 뼈대 모형이면 바인드 자세)
//   - 짓는 때(또는 슬라이더를 움직일 때) 한 번 셈한다. 셰이더 비용과 기능 비트가 없다.
//   - MeshBuilder 부위는 addPart 의 sphereNormalCenter, sphereNormalBlend 로 준다. GLB 는 얼굴, 머리카락 재질 범위의 꼭짓점에 이 함수를 불러 createMesh 앞에 vertexData 에 다시 쓰거나, 실행 중이면 ToonRenderer.updateMeshNormals 로 올린다.
//==============================================================================
/**
 * @param { ArrayLike<number> } positions - 꼭짓점마다 [x, y, z].
 * @param { ArrayLike<number> | null } normals - 꼭짓점마다 원래 노멀 [x, y, z]. (null 이나 빈 배열이면 구 노멀)
 * @param { Array<number> } center - 구의 중심 [x, y, z]. (positions 와 같은 좌표)
 * @param { number } blend - 구 노멀 몫. (0 ~ 1, 0 이면 원래 노멀 그대로)
 * @returns { Float32Array } 꼭짓점마다 섞은 단위 노멀 [x, y, z]. (positions 와 같은 길이)
 * @example <caption>울퉁불퉁한 머리 덩어리의 노멀을 구 노멀 쪽으로 섞기</caption>
 * import { blendSphereNormals, createFacetedChunkGeometry } from "./vanilla.js";
 * const head = createFacetedChunkGeometry(0.5, [1, 0.9, 1.1, 0.95], [1, 1.1, 1]);
 * const smoothNormals = blendSphereNormals(head.positions, head.normals, [0, 0, 0], 0.8);
 * const sphereNormals = blendSphereNormals(head.positions, null, [0, 0, 0], 1);
 * const length = Math.hypot(smoothNormals[0], smoothNormals[1], smoothNormals[2]);
 * if (smoothNormals.length !== head.positions.length || Math.abs(length - 1) > 1e-5 || sphereNormals.length !== head.positions.length) {
 * 	throw new Error("blendSphereNormals failed");
 * }
 * @example <caption>GLB 의 얼굴과 머리카락 재질 범위 꼭짓점만 구 노멀로 섞고 올리기</caption>
 * import { ToonRenderer, readGlbArrays, blendSphereNormals, VERTEX_FLOAT_COUNT } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/toonshading/assets/VRM1_Constraint_Twist_Sample.vrm")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer);
 * const blendTable = { Face_00_SKIN: 0.7, Hair_00_HAIR: 0.5 };
 * for (const materialRange of arrays.materialRanges) {
 * 	const blend = blendTable[materialRange.name];
 * 	if (blend === undefined) {
 * 		continue;
 * 	}
 * 	let firstVertex = Infinity;
 * 	let lastVertex = -1;
 * 	for (let index = materialRange.indexStart; index < materialRange.indexStart + materialRange.indexCount; ++index) {
 * 		firstVertex = Math.min(firstVertex, arrays.indexData[index]);
 * 		lastVertex = Math.max(lastVertex, arrays.indexData[index]);
 * 	}
 * 	const vertexCount = lastVertex - firstVertex + 1;
 * 	const positions = new Float32Array(vertexCount * 3);
 * 	const normals = new Float32Array(vertexCount * 3);
 * 	const minimum = [Infinity, Infinity, Infinity];
 * 	const maximum = [-Infinity, -Infinity, -Infinity];
 * 	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
 * 		const offset = (firstVertex + vertexIndex) * VERTEX_FLOAT_COUNT;
 * 		for (let axis = 0; axis < 3; ++axis) {
 * 			positions[vertexIndex * 3 + axis] = arrays.vertexData[offset + axis];
 * 			normals[vertexIndex * 3 + axis] = arrays.vertexData[offset + 3 + axis];
 * 			minimum[axis] = Math.min(minimum[axis], arrays.vertexData[offset + axis]);
 * 			maximum[axis] = Math.max(maximum[axis], arrays.vertexData[offset + axis]);
 * 		}
 * 	}
 * 	const center = [(minimum[0] + maximum[0]) / 2, (minimum[1] + maximum[1]) / 2, (minimum[2] + maximum[2]) / 2 - 0.05];
 * 	const blended = blendSphereNormals(positions, normals, center, blend);
 * 	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
 * 		arrays.vertexData.set(blended.subarray(vertexIndex * 3, vertexIndex * 3 + 3), (firstVertex + vertexIndex) * VERTEX_FLOAT_COUNT + 3);
 * 	}
 * }
 * const mesh = renderer.createMesh(arrays);
 * renderer.deleteMesh(mesh);
 */
export function blendSphereNormals(positions, normals, center, blend) {
	const vertexCount = System.Math.floor(positions.length / 3);
	const result = new System.Float32Array(vertexCount * 3);
	const hasNormals = normals !== null && normals !== undefined && normals.length >= vertexCount * 3 && vertexCount > 0;
	const sphereBlend = System.Math.min(1, System.Math.max(0, blend));
	if (hasNormals && sphereBlend <= 0) {
		for (let index = 0; index < vertexCount * 3; ++index) {
			result[index] = normals[index];
		}
		return result;
	}
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		const offset = vertexIndex * 3;
		// 구 노멀. (중심에서 꼭짓점 쪽 단위 벡터)
		let sphereX = positions[offset] - center[0];
		let sphereY = positions[offset + 1] - center[1];
		let sphereZ = positions[offset + 2] - center[2];
		const sphereLength = System.Math.sqrt(sphereX * sphereX + sphereY * sphereY + sphereZ * sphereZ);
		if (sphereLength < 0.000001) {
			sphereX = 0;
			sphereY = 1;
			sphereZ = 0;
		}
		else {
			sphereX /= sphereLength;
			sphereY /= sphereLength;
			sphereZ /= sphereLength;
		}
		const originalX = hasNormals ? normals[offset] : sphereX;
		const originalY = hasNormals ? normals[offset + 1] : sphereY;
		const originalZ = hasNormals ? normals[offset + 2] : sphereZ;
		// 섞어 다시 단위 길이로.
		const mixedX = originalX * (1 - sphereBlend) + sphereX * sphereBlend;
		const mixedY = originalY * (1 - sphereBlend) + sphereY * sphereBlend;
		const mixedZ = originalZ * (1 - sphereBlend) + sphereZ * sphereBlend;
		const mixedLength = System.Math.sqrt(mixedX * mixedX + mixedY * mixedY + mixedZ * mixedZ);
		if (mixedLength < 0.000001) {
			result[offset] = 0;
			result[offset + 1] = 1;
			result[offset + 2] = 0;
			continue;
		}
		result[offset] = mixedX / mixedLength;
		result[offset + 1] = mixedY / mixedLength;
		result[offset + 2] = mixedZ / mixedLength;
	}
	return result;
}


//==============================================================================
// 모프 위치 델타를 행렬로 옮기기. (왼쪽 위 3x3 만 곱한다, 옮김은 델타에 닿지 않는다)
//==============================================================================
/**
 * @param { ArrayLike<number> } deltas - 꼭짓점마다 [x, y, z] 델타.
 * @param { Float32Array } elements - Matrix4 의 수. (열 차례)
 * @returns { Float64Array } 옮긴 델타.
 */
function transformPositionDeltas(deltas, elements) {
	const result = new System.Float64Array(deltas.length);
	for (let offset = 0; offset + 2 < deltas.length; offset += 3) {
		const x = deltas[offset];
		const y = deltas[offset + 1];
		const z = deltas[offset + 2];
		result[offset] = elements[0] * x + elements[4] * y + elements[8] * z;
		result[offset + 1] = elements[1] * x + elements[5] * y + elements[9] * z;
		result[offset + 2] = elements[2] * x + elements[6] * y + elements[10] * z;
	}
	return result;
}

//==============================================================================
// 모프 노멀 델타를 노멀 행렬로 옮기기. (MeshBuilder.addTriangles 가 노멀을 노멀 행렬로 옮겨 길이 1 로 줄이는 것과 같은 몫)
// - 노멀 행렬을 곱한 뒤 행렬식의 세제곱근으로 나눈다. (닮음 변환이면 노멀 행렬 = 돌림 / 배라 델타가 돌림만 받는다, 고르지 않은 배는 그 근사)
//==============================================================================
/**
 * @param { ArrayLike<number> } deltas - 꼭짓점마다 [x, y, z] 노멀 델타.
 * @param { Array<number> } normalMatrix - readNormalMatrix 의 3x3. (행 차례)
 * @returns { Float64Array } 옮긴 노멀 델타.
 */
function transformNormalDeltas(deltas, normalMatrix) {
	const determinant = normalMatrix[0] * (normalMatrix[4] * normalMatrix[8] - normalMatrix[5] * normalMatrix[7]) - normalMatrix[1] * (normalMatrix[3] * normalMatrix[8] - normalMatrix[5] * normalMatrix[6]) + normalMatrix[2] * (normalMatrix[3] * normalMatrix[7] - normalMatrix[4] * normalMatrix[6]);
	const scale = System.Math.abs(determinant) > 1e-20 ? 1 / System.Math.cbrt(System.Math.abs(determinant)) : 1;
	const result = new System.Float64Array(deltas.length);
	for (let offset = 0; offset + 2 < deltas.length; offset += 3) {
		const x = deltas[offset];
		const y = deltas[offset + 1];
		const z = deltas[offset + 2];
		result[offset] = (normalMatrix[0] * x + normalMatrix[1] * y + normalMatrix[2] * z) * scale;
		result[offset + 1] = (normalMatrix[3] * x + normalMatrix[4] * y + normalMatrix[5] * z) * scale;
		result[offset + 2] = (normalMatrix[6] * x + normalMatrix[7] * y + normalMatrix[8] * z) * scale;
	}
	return result;
}


//==============================================================================
// 모형 한 덩어리를 짓는 것.
//==============================================================================
/**
 * @example <caption>부품 여럿을 한 메시로 짓고 몸의 한 부위만 따로 그리기</caption>
 * import { ToonRenderer, MeshBuilder, createRoundedBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const builder = new MeshBuilder();
 * builder.addPart(createRoundedBoxGeometry(1, 0.5, 0.6, 3, 0.1), Matrix4.createTranslation(0, 0.25, 0), "#d0d8e0");
 * const lampStart = builder.getIndexCount();
 * builder.addPart(createSphereGeometry(0.12, 12, 8), Matrix4.createTranslation(0.5, 0.35, 0), "#ffe080", { glow: 1.5, isUnlit: true });
 * const lampCount = builder.getIndexCount() - lampStart;
 * const mesh = renderer.createMesh(builder.readArrays());
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(1.5, 1.2, 2), Vector3.create(0, 0.2, 0), Vector3.create(0, 1, 0));
 * renderer.beginFrameWithCamera(camera);
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { indexStart: 0, indexCount: lampStart });
 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { indexStart: lampStart, indexCount: lampCount, tintColor: [1, 0.5, 0.5, 1], hasOutline: false });
 * renderer.endFrame();
 */
export class MeshBuilder {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<number> } */ #vertices; // 꼭짓점의 수. (VERTEX_FLOAT_COUNT 씩)
	/** @private @type { Array<number> } */ #indices;
	/** @private @type { Array<number> } */ #outlinePositions; // 바깥선 사본의 자리. (3 씩)
	/** @private @type { Array<number> } */ #outlineBasePositions; // 바깥선 사본의 점마다 밀기 전 몸의 자리. (3 씩, 받은 껍데기는 그 자리 그대로)
	/** @private @type { Array<number> } */ #outlineIndices;
	/** @private @type { Array<number> } */ #skinValues; // 꼭짓점마다 뼈대 번호 넷과 무게 넷. (뼈대가 있는 모형만, SKIN_FLOAT_COUNT 씩)
	/** @private @type { Array<number> } */ #outlineSkinValues;
	/** @private @type { Array<number> } */ #outlineColorValues; // 바깥선 껍데기의 점마다 꼭짓점 색. (sRGB 3 씩, 모든 껍데기 점, 부품 색을 베끼고 색이 없는 껍데기는 흰색)
	/** @private @type { Array<number> } */ #outlineDepthValues; // 바깥선 껍데기의 점마다 깊이 밀기. (월드 길이 1 씩, 준 껍데기가 있을 때만, 없는 점은 0)
	/** @private @type { Array<number> } */ #outlineUvValues; // 바깥선 껍데기의 점마다 텍스처 좌표. (2 씩, UV 가 있는 껍데기가 있을 때만, 없는 점은 0)
	/** @private @type { Array<number> } */ #uvValues; // 꼭짓점마다 텍스처 좌표 둘. (UV 를 준 꼭짓점이 있을 때만, 없는 꼭짓점은 0)
	/** @private @type { Array<number> } */ #uv1Values; // 꼭짓점마다 2 번 텍스처 좌표 둘. (같은 꼴)
	/** @private @type { Array<object> } */ #materialRanges; // 재질 범위. ({ name, indexStart, indexCount, ... })
	/** @private @type { Array<object> } */ #morphTargets; // 모프 타깃. (이름마다 하나, { name, weight 기본 가중치, chunks 몸 [{ firstVertex, positionDeltas, normalDeltas }], outlineChunks 껍데기 [{ firstVertex, positionDeltas }] })

	//==============================================================================
	// 생성.
	//==============================================================================
	constructor() {
		this.#vertices = [];
		this.#indices = [];
		this.#outlinePositions = [];
		this.#outlineBasePositions = [];
		this.#outlineIndices = [];
		this.#skinValues = [];
		this.#outlineSkinValues = [];
		this.#outlineColorValues = [];
		this.#outlineDepthValues = [];
		this.#outlineUvValues = [];
		this.#uvValues = [];
		this.#uv1Values = [];
		this.#materialRanges = [];
		this.#morphTargets = [];
	}

	//==============================================================================
	// 비었는지.
	//==============================================================================
	/**
	 * @returns { boolean } 몸의 삼각형이 하나도 없으면 true.
	 */
	isEmpty() {
		return this.#indices.length === 0;
	}

	//==============================================================================
	// 지금까지 담은 몸의 꼭짓점 번호 수. (한 부위의 몸이 든 자리를 따로 그릴 때 그 앞뒤로 읽음)
	//==============================================================================
	/**
	 * @returns { number } 몸의 꼭짓점 번호 수. (indexData 의 길이)
	 * @example <caption>바퀴 부위가 든 자리를 적어 두기</caption>
	 * import { MeshBuilder, createBoxGeometry, createCylinderGeometry, createPartMatrix, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1.2, 0.4, 0.6), Matrix4.createTranslation(0, 0.4, 0), "#c04040");
	 * const wheelStart = builder.getIndexCount();
	 * builder.addPart(createCylinderGeometry(0.2, 0.2, 0.1, 16), createPartMatrix(null, [0.4, 0.2, 0.35], [Math.PI / 2, 0, 0], null), "#303030");
	 * const wheelRange = { indexStart: wheelStart, indexCount: builder.getIndexCount() - wheelStart };
	 */
	getIndexCount() {
		return this.#indices.length;
	}

	//==============================================================================
	// 지금까지 담은 바깥선 껍데기의 꼭짓점 번호 수. (한 부위의 껍데기가 든 자리를 따로 그릴 때 그 앞뒤로 읽음)
	//==============================================================================
	/**
	 * @returns { number } 바깥선 껍데기의 꼭짓점 번호 수. (outlineIndexData 의 길이)
	 * @example <caption>창의 바깥선 껍데기만 따로 그릴 자리</caption>
	 * import { MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#a0a0a0");
	 * const windowOutlineStart = builder.getOutlineIndexCount();
	 * builder.addPart(createBoxGeometry(0.4, 0.3, 0.05), Matrix4.createTranslation(0, 0.1, 0.5), "#80c0ff", { outlineWidth: 0.01 });
	 * const windowOutlineRange = { outlineIndexStart: windowOutlineStart, outlineIndexCount: builder.getOutlineIndexCount() - windowOutlineStart };
	 */
	getOutlineIndexCount() {
		return this.#outlineIndices.length;
	}

	//==============================================================================
	// 지금까지 담은 몸의 꼭짓점 수. (addTriangles 앞에 읽어 addMorphTargets 의 firstVertex 로 준다)
	//==============================================================================
	/**
	 * @returns { number } 몸의 꼭짓점 수. (vertexData 의 길이 / VERTEX_FLOAT_COUNT)
	 * @example <caption>두 번째 부품의 첫 꼭짓점 번호 읽기</caption>
	 * import { MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#a0a0a0");
	 * const firstVertex = builder.getVertexCount();
	 * builder.addPart(createBoxGeometry(0.5, 0.5, 0.5), Matrix4.createTranslation(0, 1, 0), "#c08080");
	 * if (builder.getVertexCount() <= firstVertex) {
	 * 	throw new Error("unexpected vertex count");
	 * }
	 */
	getVertexCount() {
		return this.#vertices.length / VERTEX_FLOAT_COUNT;
	}

	//==============================================================================
	// 담은 몸 꼭짓점의 무늬 칸(vertexDetail) 쓰기. (firstVertex 부터 details 의 4 개씩, 꼭짓점마다 다른 값, 툰 렌더러의 꼭짓점 그늘 채널)
	// - getVertexCount 로 부위의 첫 꼭짓점을 읽어 두고 부위를 담은 뒤 그 자리에 쓴다. 자리가 담은 꼭짓점 밖이면 던진다.
	//==============================================================================
	/**
	 * @param { number } firstVertex - 쓸 첫 꼭짓점 번호.
	 * @param { ArrayLike<number> } details - 꼭짓점마다 [x, y, z, w] 를 잇댄 수. (길이가 4 의 배수)
	 * @example <caption>구의 위쪽 꼭짓점만 무늬 칸 x 를 1 로 (꼭짓점 그늘 문턱을 빛 쪽으로)</caption>
	 * import { MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const geometry = createSphereGeometry(0.5, 16, 8);
	 * const firstVertex = builder.getVertexCount();
	 * builder.addPart(geometry, Matrix4.createIdentity(), "#f0d8c8", { detail: [0.5, 1, 0, 0] });
	 * const details = [];
	 * for (let index = 0; index < geometry.positions.length; index += 3) {
	 * 	details.push(geometry.positions[index + 1] > 0 ? 1 : 0.5, 1, 0, 0);
	 * }
	 * builder.writeVertexDetails(firstVertex, details);
	 */
	writeVertexDetails(firstVertex, details) {
		const vertexCount = System.Math.floor(details.length / 4);
		if (!System.Number.isInteger(firstVertex) || firstVertex < 0 || details.length % 4 !== 0 || firstVertex + vertexCount > this.getVertexCount()) {
			throw new System.Error(`vertex details are out of range: ${firstVertex}, ${details.length}`);
		}
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const offset = (firstVertex + vertexIndex) * VERTEX_FLOAT_COUNT + 11;
			this.#vertices[offset] = details[vertexIndex * 4];
			this.#vertices[offset + 1] = details[vertexIndex * 4 + 1];
			this.#vertices[offset + 2] = details[vertexIndex * 4 + 2];
			this.#vertices[offset + 3] = details[vertexIndex * 4 + 3];
		}
	}

	//==============================================================================
	// 담은 몸 꼭짓점의 색 쓰기. (firstVertex 부터 colors 의 3 개씩, 꼭짓점마다 다른 몸 색, 구워 둔 꼭짓점 그늘이나 그라데이션)
	// - getVertexCount 로 부위의 첫 꼭짓점을 읽어 두고 부위를 담은 뒤 그 자리에 쓴다. 자리가 담은 꼭짓점 밖이면 던진다.
	// - 값은 addTriangles 의 color 와 같은 뜻이다. (바탕 텍스처에 곱하는 몸 색, 0 ~ 1)
	//==============================================================================
	/**
	 * @param { number } firstVertex - 쓸 첫 꼭짓점 번호.
	 * @param { ArrayLike<number> } colors - 꼭짓점마다 [r, g, b] 를 잇댄 수. (길이가 3 의 배수)
	 * @example <caption>구의 아래쪽 꼭짓점만 어둡게 (세로 그라데이션)</caption>
	 * import { MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const geometry = createSphereGeometry(0.5, 16, 8);
	 * const firstVertex = builder.getVertexCount();
	 * builder.addPart(geometry, Matrix4.createIdentity(), "#ffffff");
	 * const colors = [];
	 * for (let index = 0; index < geometry.positions.length; index += 3) {
	 * 	const shade = 0.5 + geometry.positions[index + 1];
	 * 	colors.push(shade, shade, shade);
	 * }
	 * builder.writeVertexColors(firstVertex, colors);
	 */
	writeVertexColors(firstVertex, colors) {
		const vertexCount = System.Math.floor(colors.length / 3);
		if (!System.Number.isInteger(firstVertex) || firstVertex < 0 || colors.length % 3 !== 0 || firstVertex + vertexCount > this.getVertexCount()) {
			throw new System.Error(`vertex colors are out of range: ${firstVertex}, ${colors.length}`);
		}
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const offset = (firstVertex + vertexIndex) * VERTEX_FLOAT_COUNT + 6;
			this.#vertices[offset] = colors[vertexIndex * 3];
			this.#vertices[offset + 1] = colors[vertexIndex * 3 + 1];
			this.#vertices[offset + 2] = colors[vertexIndex * 3 + 2];
		}
	}

	//==============================================================================
	// 지금까지 담은 바깥선 껍데기의 꼭짓점 수. (addTriangleShell, addOutlineTriangles 앞에 읽어 addOutlineMorphTargets 의 firstOutlineVertex 로 준다)
	//==============================================================================
	/**
	 * @returns { number } 바깥선 껍데기의 꼭짓점 수. (outlineVertexData 의 길이 / 3)
	 * @example <caption>껍데기를 담기 전과 뒤의 꼭짓점 수</caption>
	 * import { MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const firstOutlineVertex = builder.getOutlineVertexCount();
	 * builder.addPart(createSphereGeometry(0.5, 12, 8), Matrix4.createIdentity(), "#f0e0d0", { outlineWidth: 0.02 });
	 * if (builder.getOutlineVertexCount() - firstOutlineVertex !== builder.getVertexCount()) {
	 * 	throw new Error("unexpected outline vertex count");
	 * }
	 */
	getOutlineVertexCount() {
		return this.#outlinePositions.length / 3;
	}

	//==============================================================================
	// 모프 타깃 하나 찾기. (이름이 같은 것, 없으면 기본 가중치와 함께 더한다)
	//==============================================================================
	/**
	 * @param { string } targetName - 타깃 이름.
	 * @param { number } weight - 처음 더할 때의 기본 가중치.
	 * @returns { object } { name, weight, chunks, outlineChunks }
	 * @private
	 */
	readMorphTarget(targetName, weight) {
		for (const morphTarget of this.#morphTargets) {
			if (morphTarget.name === targetName) {
				return morphTarget;
			}
		}
		const morphTarget = { name: targetName, weight: weight, chunks: [], outlineChunks: [] };
		this.#morphTargets.push(morphTarget);
		return morphTarget;
	}

	//==============================================================================
	// 방금 담은 몸 꼭짓점들의 모프 타깃(블렌드 셰이프) 담기. (glTF morph targets 의 위치와 노멀 델타, ToonRenderer 가 그리기 꼴의 morphWeights 로 건다)
	// - 델타는 addTriangles 에 준 positions 와 같은 차례, 같은 좌표다. matrix 는 그 addTriangles 의 행렬을 준다. (위치 델타는 왼쪽 위 3x3, 노멀 델타는 노멀 행렬로 옮긴다)
	// - 이름이 같은 타깃은 한 타깃으로 모은다. (여러 프리미티브와 부품이 한 이름을 나눠 가진다, 유니티의 블렌드 셰이프 이름과 엔진 SkinnedModel.setMorphWeight 처럼 이름 하나가 모두를 움직인다)
	//   타깃 차례는 처음 담은 차례다. 기본 가중치(GLB 의 mesh.weights)는 그 이름을 처음 담을 때의 값이다.
	// - 바깥선 껍데기도 같이 움직이려면 그 껍데기 꼭짓점에 addOutlineMorphTargets 를 부른다. (readGlbArrays 는 둘 다 부른다)
	//==============================================================================
	/**
	 * @param { number } firstVertex - 델타의 첫 꼭짓점 번호. (addTriangles 앞에 읽은 getVertexCount)
	 * @param { Array<object> } morphTargets - [{ name, positionDeltas, normalDeltas }] (델타는 꼭짓점마다 x, y, z, normalDeltas 는 없으면 null)
	 * @param { Matrix4 } matrix - 그 꼭짓점을 담을 때 곱한 행렬.
	 * @param { ArrayLike<number> | null } [morphWeights] - 타깃마다의 기본 가중치. (morphTargets 와 같은 차례, 기본 null 이면 0)
	 * @example <caption>구의 윗반만 부풀리는 타깃을 담기</caption>
	 * import { MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const sphere = createSphereGeometry(0.5, 16, 12);
	 * const matrix = Matrix4.createTranslation(0, 1, 0);
	 * const firstVertex = builder.getVertexCount();
	 * builder.addTriangles(sphere.positions, sphere.normals, sphere.indices, matrix, [0.9, 0.8, 0.7], 0, false, null, null);
	 * const positionDeltas = new Float32Array(sphere.positions.length);
	 * for (let pointIndex = 0; pointIndex < positionDeltas.length; pointIndex += 3) {
	 * 	const upper = Math.max(0, sphere.positions[pointIndex + 1]);
	 * 	positionDeltas[pointIndex] = sphere.normals[pointIndex] * upper * 0.2;
	 * 	positionDeltas[pointIndex + 1] = sphere.normals[pointIndex + 1] * upper * 0.2;
	 * 	positionDeltas[pointIndex + 2] = sphere.normals[pointIndex + 2] * upper * 0.2;
	 * }
	 * builder.addMorphTargets(firstVertex, [{ name: "puff", positionDeltas: positionDeltas, normalDeltas: null }], matrix, [0.25]);
	 * const arrays = builder.readArrays();
	 * if (arrays.morphTargets.length !== 1 || arrays.morphTargets[0].name !== "puff" || arrays.morphWeights[0] !== 0.25) {
	 * 	throw new Error("unexpected morph targets");
	 * }
	 */
	addMorphTargets(firstVertex, morphTargets, matrix, morphWeights = null) {
		const elements = matrix.getElements();
		const normalMatrix = this.readNormalMatrix(elements);
		const vertexCount = this.getVertexCount();
		for (let targetIndex = 0; targetIndex < morphTargets.length; ++targetIndex) {
			const morphTarget = morphTargets[targetIndex];
			const deltaVertexCount = morphTarget.positionDeltas.length / 3;
			if (!System.Number.isInteger(firstVertex) || firstVertex < 0 || !System.Number.isInteger(deltaVertexCount) || firstVertex + deltaVertexCount > vertexCount) {
				throw new System.Error(`모프 타깃 ${morphTarget.name} 의 자리가 맞지 않습니다: ${firstVertex} 번부터 위치 델타 ${morphTarget.positionDeltas.length} 개 (몸 꼭짓점 ${vertexCount} 개)`);
			}
			const normalDeltas = morphTarget.normalDeltas !== undefined && morphTarget.normalDeltas !== null ? morphTarget.normalDeltas : null;
			if (normalDeltas !== null && normalDeltas.length !== morphTarget.positionDeltas.length) {
				throw new System.Error(`모프 타깃 ${morphTarget.name} 의 노멀 델타 수 ${normalDeltas.length} 가 위치 델타 수 ${morphTarget.positionDeltas.length} 와 다릅니다.`);
			}
			const weight = morphWeights !== null && targetIndex < morphWeights.length ? morphWeights[targetIndex] : 0;
			const target = this.readMorphTarget(morphTarget.name, weight);
			target.chunks.push({
				firstVertex: firstVertex,
				positionDeltas: transformPositionDeltas(morphTarget.positionDeltas, elements),
				normalDeltas: normalDeltas !== null ? transformNormalDeltas(normalDeltas, normalMatrix) : null,
			});
		}
	}

	//==============================================================================
	// 방금 담은 바깥선 껍데기 꼭짓점들의 모프 타깃 담기. (위치 델타만, 껍데기의 바탕 자리를 옮기고 미는 쪽은 지은 그대로)
	// - 델타는 addTriangleShell 이나 addOutlineTriangles 에 준 positions 와 같은 차례, 같은 좌표다. matrix 는 그 행렬을 준다.
	// - 이름은 addMorphTargets 와 같은 타깃으로 모인다. (몸과 같은 가중치로 움직인다)
	//==============================================================================
	/**
	 * @param { number } firstOutlineVertex - 델타의 첫 껍데기 꼭짓점 번호. (껍데기를 담기 앞에 읽은 getOutlineVertexCount)
	 * @param { Array<object> } morphTargets - [{ name, positionDeltas }] (델타는 꼭짓점마다 x, y, z, 노멀 델타는 읽지 않는다)
	 * @param { Matrix4 } matrix - 그 껍데기를 담을 때 곱한 행렬.
	 * @example <caption>몸과 껍데기에 같은 타깃을 담기</caption>
	 * import { MeshBuilder, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const sphere = createSphereGeometry(0.5, 16, 12);
	 * const matrix = Matrix4.createIdentity();
	 * const positionDeltas = new Float32Array(sphere.positions.length);
	 * for (let pointIndex = 1; pointIndex < positionDeltas.length; pointIndex += 3) {
	 * 	positionDeltas[pointIndex] = 0.3;
	 * }
	 * const firstVertex = builder.getVertexCount();
	 * builder.addTriangles(sphere.positions, sphere.normals, sphere.indices, matrix, [0.9, 0.8, 0.7], 0, false, null, null);
	 * builder.addMorphTargets(firstVertex, [{ name: "lift", positionDeltas: positionDeltas, normalDeltas: null }], matrix);
	 * const firstOutlineVertex = builder.getOutlineVertexCount();
	 * builder.addTriangleShell(sphere.positions, sphere.normals, sphere.indices, matrix, 0.02, null, null);
	 * builder.addOutlineMorphTargets(firstOutlineVertex, [{ name: "lift", positionDeltas: positionDeltas }], matrix);
	 * const arrays = builder.readArrays();
	 * if (arrays.outlineMorphTargets.length !== 1 || arrays.outlineMorphVertexRange[1] !== sphere.positions.length / 3) {
	 * 	throw new Error("unexpected outline morph targets");
	 * }
	 */
	addOutlineMorphTargets(firstOutlineVertex, morphTargets, matrix) {
		const elements = matrix.getElements();
		const outlineVertexCount = this.getOutlineVertexCount();
		for (const morphTarget of morphTargets) {
			const deltaVertexCount = morphTarget.positionDeltas.length / 3;
			if (!System.Number.isInteger(firstOutlineVertex) || firstOutlineVertex < 0 || !System.Number.isInteger(deltaVertexCount) || firstOutlineVertex + deltaVertexCount > outlineVertexCount) {
				throw new System.Error(`모프 타깃 ${morphTarget.name} 의 껍데기 자리가 맞지 않습니다: ${firstOutlineVertex} 번부터 위치 델타 ${morphTarget.positionDeltas.length} 개 (껍데기 꼭짓점 ${outlineVertexCount} 개)`);
			}
			const target = this.readMorphTarget(morphTarget.name, 0);
			target.outlineChunks.push({ firstVertex: firstOutlineVertex, positionDeltas: transformPositionDeltas(morphTarget.positionDeltas, elements) });
		}
	}

	//==============================================================================
	// 다 지은 모프 타깃 배열. (readArrays 의 morphTargets, morphWeights, morphVertexRange, outlineMorphTargets, outlineMorphVertexRange)
	// - 몸과 껍데기마다 델타가 든 꼭짓점 범위 하나에 촘촘한 델타를 담는다. (범위 밖은 모프가 없다, 겹쳐 담은 델타는 더한다)
	// - 껍데기 타깃은 몸 타깃과 같은 차례다. (껍데기 델타가 없는 타깃은 0)
	//==============================================================================
	/**
	 * @returns { object } { morphTargets, morphWeights, morphVertexRange, outlineMorphTargets, outlineMorphVertexRange }
	 * @private
	 */
	readMorphArrays() {
		const morphTargets = this.#morphTargets;
		const readRange = (chunkName) => {
			let first = System.Infinity;
			let end = 0;
			for (const morphTarget of morphTargets) {
				for (const chunk of morphTarget[chunkName]) {
					first = System.Math.min(first, chunk.firstVertex);
					end = System.Math.max(end, chunk.firstVertex + chunk.positionDeltas.length / 3);
				}
			}
			return first < end ? [first, end - first] : [0, 0];
		};
		const morphVertexRange = readRange("chunks");
		const outlineMorphVertexRange = readRange("outlineChunks");
		const result = { morphTargets: [], morphWeights: new System.Float32Array(morphTargets.length), morphVertexRange: morphVertexRange, outlineMorphTargets: [], outlineMorphVertexRange: outlineMorphVertexRange };
		const addDeltas = (target, deltas, offset) => {
			for (let index = 0; index < deltas.length; ++index) {
				target[offset + index] += deltas[index];
			}
		};
		for (let targetIndex = 0; targetIndex < morphTargets.length; ++targetIndex) {
			const morphTarget = morphTargets[targetIndex];
			result.morphWeights[targetIndex] = morphTarget.weight;
			const positionDeltas = new System.Float32Array(morphVertexRange[1] * 3);
			const hasNormalDeltas = morphTarget.chunks.some((chunk) => {
				return chunk.normalDeltas !== null;
			});
			const normalDeltas = hasNormalDeltas ? new System.Float32Array(morphVertexRange[1] * 3) : null;
			for (const chunk of morphTarget.chunks) {
				const offset = (chunk.firstVertex - morphVertexRange[0]) * 3;
				addDeltas(positionDeltas, chunk.positionDeltas, offset);
				if (chunk.normalDeltas !== null) {
					addDeltas(normalDeltas, chunk.normalDeltas, offset);
				}
			}
			result.morphTargets.push({ name: morphTarget.name, positionDeltas: positionDeltas, normalDeltas: normalDeltas });
			if (outlineMorphVertexRange[1] > 0) {
				const outlinePositionDeltas = new System.Float32Array(outlineMorphVertexRange[1] * 3);
				for (const chunk of morphTarget.outlineChunks) {
					addDeltas(outlinePositionDeltas, chunk.positionDeltas, (chunk.firstVertex - outlineMorphVertexRange[0]) * 3);
				}
				result.outlineMorphTargets.push({ name: morphTarget.name, positionDeltas: outlinePositionDeltas, normalDeltas: null });
			}
		}
		return result;
	}

	//==============================================================================
	// 부품 하나 더하기. (도형에 행렬을 곱해 담고, 바깥선이면 조금 키운 사본도 담음)
	//==============================================================================
	/**
	 * @param { object } geometry { positions, normals, indices, uvs (없어도 됨), uvs1 (2 번 UV, 없어도 됨) }
	 * @param { Matrix4 } matrix - 도형에 곱할 자리, 돌림, 크기 행렬.
	 * @param { string } colorText "#rrggbb"
	 * @param { object } [options] { glow 빛남(0 ~), isUnlit 빛을 받지 않음, hasOutline 바깥선(기본 있음), outlineWidth 바깥선 굵기, sphereNormalCenter 구면 노멀 중심, sphereNormalBlend 구면 노멀 몫, detail 무늬 칸, outlineDepthOffsets 바깥선 깊이 밀기 }
	 *   바깥선 껍데기는 부품 색과 도형의 UV 를 껍데기 점마다 베낀다. (readArrays 의 outlineColorData, outlineUvData, 툰 렌더러의 outlineBaseColorBlend, outlineWidthTexture, outlineColorTexture 가 읽는다)
	 *   outlineDepthOffsets 는 꼭짓점마다 하나씩 껍데기를 카메라에서 먼 쪽으로 밀 월드 길이다. (기본 없음, readArrays 의 outlineDepthData, 툰 렌더러가 outlineOffsetZ 에 더한다, 안쪽 선을 몸 뒤로 묻어 바깥 윤곽만 남기는 CEDEC 2024 의 꼭짓점 깊이 밀기)
	 *   detail [x, y, z, w] (기본 [0, 0, 0, 0]) 은 부위의 모든 꼭짓점 무늬 칸(vertexDetail) 값이다. (툰 렌더러의 vertexShadeOffsetChannel, vertexDiffuseChannel 이 읽는 채널, 꼭짓점마다 다른 값은 writeVertexDetails)
	 *   sphereNormalCenter 는 [x, y, z] 도형 좌표다. (matrix 를 곱하기 전, 도형은 가운데가 원점이라 기본 [0, 0, 0] 이 부위의 가운데) 짓는 때 matrix 로 옮겨, 곱한 뒤의 꼭짓점 자리와 노멀로 blendSphereNormals 를 셈한다.
	 *   sphereNormalBlend(0 ~ 1, 기본 0)가 0 보다 크면 그 부위의 꼭짓점 노멀만 구 노멀 쪽으로 섞는다. (툰 얼굴과 머리카락의 그늘을 구 하나의 경계처럼 매끈하게, blendSphereNormals)
	 *   감기 맞추기와 바깥선 껍데기는 원래 노멀로 짓는다. (모양은 그대로, 빛 셈의 노멀만 바뀜) 주지 않거나 0 이면 지은 배열이 바이트까지 그대로다.
	 * @example <caption>빛나는 눈과 바깥선 없는 그림자 판</caption>
	 * import { MeshBuilder, createSphereGeometry, createCylinderGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.5, 0), "#f0e0d0", { outlineWidth: 0.03 });
	 * builder.addPart(createSphereGeometry(0.06, 10, 8), Matrix4.createTranslation(0.15, 0.6, 0.45), "#40ffff", { glow: 2, isUnlit: true, hasOutline: false });
	 * builder.addPart(createCylinderGeometry(0.5, 0.5, 0.01, 24), Matrix4.createTranslation(0, 0.005, 0), "#202020", { hasOutline: false });
	 * @example <caption>기둥과 고리 부위에 다른 바탕 텍스처 주기 (addPart 앞뒤로 getIndexCount 를 읽어 그 부위의 몸 번호 자리만 따로 그림, 이름을 붙여 두려면 addMaterialRange)</caption>
	 * import { ToonRenderer, MeshBuilder, createCylinderGeometry, createTorusGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * const pillarStart = builder.getIndexCount();
	 * builder.addPart(createCylinderGeometry(0.3, 0.3, 1.2, 24), Matrix4.createTranslation(0, 0.6, 0), "#ffffff");
	 * const pillarCount = builder.getIndexCount() - pillarStart;
	 * const ringStart = builder.getIndexCount();
	 * builder.addPart(createTorusGeometry(0.45, 0.06, 12, 32), Matrix4.createTranslation(0, 1, 0), "#ffffff");
	 * const ringCount = builder.getIndexCount() - ringStart;
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const stoneTexture = renderer.createTexture({ width: 2, height: 2, data: new Uint8Array([200, 190, 170, 255, 120, 110, 100, 255, 120, 110, 100, 255, 200, 190, 170, 255]) }, { isMipmapped: false, isFiltered: false });
	 * const goldTexture = renderer.createTexture({ width: 2, height: 1, data: new Uint8Array([255, 220, 120, 255, 200, 150, 40, 255]) }, { isMipmapped: false });
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.2, 3), Vector3.create(0, 0.7, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { indexStart: pillarStart, indexCount: pillarCount, baseColorTexture: stoneTexture, uvTransform: [0, 0, 4, 2] });
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { indexStart: ringStart, indexCount: ringCount, baseColorTexture: goldTexture });
	 * renderer.endFrame();
	 * @example <caption>각진 머리 덩어리의 그늘을 구면 노멀로 매끈하게</caption>
	 * import { ToonRenderer, MeshBuilder, createFacetedChunkGeometry, createPartMatrix, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * const headMatrix = createPartMatrix(null, [0, 1.2, 0], null, [1, 1.1, 1]);
	 * builder.addPart(createFacetedChunkGeometry(0.4, [1, 0.92, 1.08, 0.96], [1, 1, 1]), headMatrix, "#f8e0c8", { sphereNormalCenter: [0, 0, -0.05], sphereNormalBlend: 0.85 });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.4, 2.5), Vector3.create(0, 1.2, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 */
	addPart(geometry, matrix, colorText, options = {}) {
		const color = readColorValues(colorText);
		const glow = options.glow !== undefined ? options.glow : 0;
		const unlit = options.isUnlit === true ? 1 : 0;
		const hasOutline = options.hasOutline !== false;
		const outlineWidth = options.outlineWidth !== undefined ? options.outlineWidth : DEFAULT_OUTLINE_WIDTH;
		const detail = options.detail !== undefined && options.detail !== null ? options.detail : DEFAULT_DETAIL;
		const elements = matrix.getElements();
		const normalMatrix = this.readNormalMatrix(elements);
		const positions = geometry.positions;
		const normals = geometry.normals;
		const startIndex = this.#vertices.length / VERTEX_FLOAT_COUNT;
		const worldPositions = [];
		const worldNormals = [];
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			const transformedPoint = matrix.transformPoint(positions[pointIndex], positions[pointIndex + 1], positions[pointIndex + 2]);
			const normalX = normalMatrix[0] * normals[pointIndex] + normalMatrix[1] * normals[pointIndex + 1] + normalMatrix[2] * normals[pointIndex + 2];
			const normalY = normalMatrix[3] * normals[pointIndex] + normalMatrix[4] * normals[pointIndex + 1] + normalMatrix[5] * normals[pointIndex + 2];
			const normalZ = normalMatrix[6] * normals[pointIndex] + normalMatrix[7] * normals[pointIndex + 1] + normalMatrix[8] * normals[pointIndex + 2];
			const normalLength = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
			const unitX = normalLength > 0 ? normalX / normalLength : 0;
			const unitY = normalLength > 0 ? normalY / normalLength : 1;
			const unitZ = normalLength > 0 ? normalZ / normalLength : 0;
			worldPositions.push(transformedPoint.x, transformedPoint.y, transformedPoint.z);
			worldNormals.push(unitX, unitY, unitZ);
			this.#vertices.push(transformedPoint.x, transformedPoint.y, transformedPoint.z, unitX, unitY, unitZ, color[0], color[1], color[2], glow, unlit, detail[0], detail[1], detail[2], detail[3]);
		}
		// 구면 노멀. (몫을 준 부위만, 담은 꼭짓점의 노멀 칸만 바꾼다, 감기와 바깥선은 원래 노멀 worldNormals 로 짓는다)
		const sphereNormalBlend = options.sphereNormalBlend !== undefined ? options.sphereNormalBlend : 0;
		if (sphereNormalBlend > 0) {
			const sphereNormalCenter = options.sphereNormalCenter !== undefined ? options.sphereNormalCenter : [0, 0, 0];
			const worldCenter = matrix.transformPoint(sphereNormalCenter[0], sphereNormalCenter[1], sphereNormalCenter[2]);
			const blendedNormals = blendSphereNormals(worldPositions, worldNormals, [worldCenter.x, worldCenter.y, worldCenter.z], sphereNormalBlend);
			for (let vertexIndex = 0; vertexIndex < blendedNormals.length / 3; ++vertexIndex) {
				const vertexOffset = (startIndex + vertexIndex) * VERTEX_FLOAT_COUNT;
				this.#vertices[vertexOffset + 3] = blendedNormals[vertexIndex * 3];
				this.#vertices[vertexOffset + 4] = blendedNormals[vertexIndex * 3 + 1];
				this.#vertices[vertexOffset + 5] = blendedNormals[vertexIndex * 3 + 2];
			}
		}
		this.pushUvValues(geometry.uvs !== undefined && geometry.uvs.length >= positions.length / 3 * 2 ? geometry.uvs : null, positions.length / 3);
		this.pushUv1Values(geometry.uvs1 !== undefined && geometry.uvs1.length >= positions.length / 3 * 2 ? geometry.uvs1 : null, positions.length / 3);
		const flips = this.readTriangleFlips(geometry.indices, worldPositions, worldNormals);
		this.pushTriangles(this.#indices, geometry.indices, flips, startIndex);
		if (!hasOutline) {
			return;
		}
		// 바깥선 사본. (변환한 점마다 바깥으로 굵기만큼 밀어, 부품의 모양과 크기와 상관없이 어디서나 같은 굵기)
		const offsets = this.readOutlineOffsets(worldPositions, worldNormals, outlineWidth);
		const outlineStartIndex = this.#outlinePositions.length / 3;
		for (let pointIndex = 0; pointIndex < worldPositions.length; pointIndex += 3) {
			const pointX = worldPositions[pointIndex] + offsets[pointIndex];
			const pointY = worldPositions[pointIndex + 1] + offsets[pointIndex + 1];
			const pointZ = worldPositions[pointIndex + 2] + offsets[pointIndex + 2];
			this.#outlinePositions.push(pointX, pointY, pointZ);
			this.#outlineBasePositions.push(worldPositions[pointIndex], worldPositions[pointIndex + 1], worldPositions[pointIndex + 2]);
		}
		this.pushShellTriangles(this.#outlineIndices, geometry.indices, flips, outlineStartIndex, worldPositions, offsets);
		const vertexCount = positions.length / 3;
		const outlineDepthOffsets = options.outlineDepthOffsets !== undefined && options.outlineDepthOffsets !== null && options.outlineDepthOffsets.length >= vertexCount ? options.outlineDepthOffsets : null;
		this.pushOutlineVertexValues(color, geometry.uvs !== undefined && geometry.uvs.length >= vertexCount * 2 ? geometry.uvs : null, outlineDepthOffsets, vertexCount);
	}

	//==============================================================================
	// 네모 면 하나 더하기. (블록 지형과 바닥 같은 면, 네 점은 둘레 차례, 바깥선 없음)
	//==============================================================================
	/**
	 * @param { Array<Array<number>> } corners 네 점 [x, y, z]
	 * @param { Array<number> } normal [x, y, z]
	 * @param { Array<number> } color [r, g, b] sRGB.
	 * @param { number } pattern 무늬 번호. (뜻은 셰이더가 정함, 0 이면 없음)
	 * @param { Array<number> | null } patternColor [r, g, b] 무늬 색. (없으면 null)
	 * @param { boolean } isUnlit 빛을 받지 않음.
	 * @example <caption>무늬를 넣은 바닥 칸 두 개</caption>
	 * import { MeshBuilder, readColorValues } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const grassColor = readColorValues("#60a040");
	 * builder.addQuad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, 1, 0], grassColor, 0, null, false);
	 * builder.addQuad([[1, 0, 0], [2, 0, 0], [2, 0, 1], [1, 0, 1]], [0, 1, 0], grassColor, 1, [0.4, 0.7, 0.3], false);
	 */
	addQuad(corners, normal, color, pattern, patternColor, isUnlit) {
		const startIndex = this.#vertices.length / VERTEX_FLOAT_COUNT;
		const patternRed = patternColor !== null ? patternColor[0] : 0;
		const patternGreen = patternColor !== null ? patternColor[1] : 0;
		const patternBlue = patternColor !== null ? patternColor[2] : 0;
		const unlit = isUnlit ? 1 : 0;
		for (const corner of corners) {
			this.#vertices.push(corner[0], corner[1], corner[2], normal[0], normal[1], normal[2], color[0], color[1], color[2], 0, unlit, pattern, patternRed, patternGreen, patternBlue);
		}
		this.pushUvValues(null, 4);
		this.pushUv1Values(null, 4);
		// 첫 삼각형의 면 노멀이 주어진 노멀과 반대면 감기를 뒤집는다.
		const firstEdge = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
		const secondEdge = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
		const faceNormalX = firstEdge[1] * secondEdge[2] - firstEdge[2] * secondEdge[1];
		const faceNormalY = firstEdge[2] * secondEdge[0] - firstEdge[0] * secondEdge[2];
		const faceNormalZ = firstEdge[0] * secondEdge[1] - firstEdge[1] * secondEdge[0];
		const isFlipped = faceNormalX * normal[0] + faceNormalY * normal[1] + faceNormalZ * normal[2] < 0;
		if (isFlipped) {
			this.#indices.push(startIndex, startIndex + 2, startIndex + 1, startIndex, startIndex + 3, startIndex + 2);
		}
		else {
			this.#indices.push(startIndex, startIndex + 1, startIndex + 2, startIndex, startIndex + 2, startIndex + 3);
		}
	}

	//==============================================================================
	// 네모 면들의 바깥선 껍데기 담기. (땅 덩어리처럼 면으로 지은 것)
	//   - 꼭짓점 자리를 1e-4 로 반올림한 것을 열쇠로 삼아 열쇠마다 서로 다른 면 법선을 한 번씩 더해 정규화하고, 꼭짓점을 그쪽으로 굵기만큼 민다.
	//   - 면의 감기는 addQuad 와 같다. (그리는 쪽이 앞면을 가려 뒷면만 보인다)
	//==============================================================================
	/**
	 * @param { Array<object> } quads { corners 네 점 [x, y, z], normal [x, y, z] }
	 * @param { number } outlineWidth - 껍데기 굵기. (꼭짓점 좌표 길이)
	 * @example <caption>블록 하나의 윗면과 옆면에 바깥선 껍데기</caption>
	 * import { MeshBuilder } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const quads = [
	 * 	{ corners: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], normal: [0, 1, 0] },
	 * 	{ corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], normal: [0, 0, 1] },
	 * ];
	 * for (const quad of quads) {
	 * 	builder.addQuad(quad.corners, quad.normal, [0.5, 0.4, 0.3], 0, null, false);
	 * }
	 * builder.addQuadShell(quads, 0.02);
	 */
	addQuadShell(quads, outlineWidth) {
		const readPointKey = (corner) => {
			return System.Math.round(corner[0] * 10000) + "," + System.Math.round(corner[1] * 10000) + "," + System.Math.round(corner[2] * 10000);
		};
		const pointNormals = new System.Map();
		for (const quad of quads) {
			const normal = quad.normal;
			const normalKey = System.Math.round(normal[0] * 1000) + "," + System.Math.round(normal[1] * 1000) + "," + System.Math.round(normal[2] * 1000);
			for (const corner of quad.corners) {
				const pointKey = readPointKey(corner);
				let entry = pointNormals.get(pointKey);
				if (entry === undefined) {
					entry = { normalKeys: [], sum: [0, 0, 0] };
					pointNormals.set(pointKey, entry);
				}
				if (entry.normalKeys.includes(normalKey)) {
					continue;
				}
				entry.normalKeys.push(normalKey);
				entry.sum[0] += normal[0];
				entry.sum[1] += normal[1];
				entry.sum[2] += normal[2];
			}
		}
		for (const quad of quads) {
			const corners = quad.corners;
			const normal = quad.normal;
			const startIndex = this.#outlinePositions.length / 3;
			for (const corner of corners) {
				const entry = pointNormals.get(readPointKey(corner));
				const sumLength = System.Math.sqrt(entry.sum[0] * entry.sum[0] + entry.sum[1] * entry.sum[1] + entry.sum[2] * entry.sum[2]);
				const scale = sumLength > 0 ? outlineWidth / sumLength : 0;
				this.#outlinePositions.push(corner[0] + entry.sum[0] * scale, corner[1] + entry.sum[1] * scale, corner[2] + entry.sum[2] * scale);
				this.#outlineBasePositions.push(corner[0], corner[1], corner[2]);
			}
			this.pushOutlineVertexValues(null, null, null, corners.length);
			const firstEdge = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1], corners[1][2] - corners[0][2]];
			const secondEdge = [corners[2][0] - corners[0][0], corners[2][1] - corners[0][1], corners[2][2] - corners[0][2]];
			const faceNormalX = firstEdge[1] * secondEdge[2] - firstEdge[2] * secondEdge[1];
			const faceNormalY = firstEdge[2] * secondEdge[0] - firstEdge[0] * secondEdge[2];
			const faceNormalZ = firstEdge[0] * secondEdge[1] - firstEdge[1] * secondEdge[0];
			const isFlipped = faceNormalX * normal[0] + faceNormalY * normal[1] + faceNormalZ * normal[2] < 0;
			if (isFlipped) {
				this.#outlineIndices.push(startIndex, startIndex + 2, startIndex + 1, startIndex, startIndex + 3, startIndex + 2);
			}
			else {
				this.#outlineIndices.push(startIndex, startIndex + 1, startIndex + 2, startIndex, startIndex + 2, startIndex + 3);
			}
		}
	}

	//==============================================================================
	// 받은 모형의 삼각형 담기. (GLB 의 프리미티브 하나, 감기는 그대로)
	//==============================================================================
	/**
	 * @param { Float32Array } positions - 꼭짓점마다 [x, y, z].
	 * @param { Float32Array } normals - 꼭짓점마다 [x, y, z] 노멀.
	 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋.
	 * @param { Matrix4 } matrix - 꼭짓점에 곱할 행렬.
	 * @param { Array<number> } color [r, g, b] sRGB.
	 * @param { number } glow - 빛남의 세기. (바탕색에 곱해 더함, 0 이면 없음)
	 * @param { boolean } isUnlit - 빛을 받지 않음.
	 * @param { ArrayLike<number> | null } joints 꼭짓점마다 뼈대 번호 넷. (없으면 null)
	 * @param { ArrayLike<number> | null } weights 꼭짓점마다 무게 넷.
	 * @param { ArrayLike<number> | null } [uvs] 꼭짓점마다 텍스처 좌표 둘. (없으면 null)
	 * @param { ArrayLike<number> | null } [uvs1] 꼭짓점마다 2 번 텍스처 좌표 둘. (없으면 null)
	 * @example <caption>코드로 만든 세모 하나를 UV 와 함께 담기</caption>
	 * import { MeshBuilder, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	 * const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
	 * const uvs = new Float32Array([0, 1, 1, 1, 0, 0]);
	 * builder.addTriangles(positions, normals, [0, 1, 2], Matrix4.createIdentity(), [1, 0.8, 0.6], 0, false, null, null, uvs);
	 * const arrays = builder.readArrays();
	 */
	addTriangles(positions, normals, indices, matrix, color, glow, isUnlit, joints, weights, uvs = null, uvs1 = null) {
		const elements = matrix.getElements();
		const normalMatrix = this.readNormalMatrix(elements);
		const unlit = isUnlit ? 1 : 0;
		const startIndex = this.#vertices.length / VERTEX_FLOAT_COUNT;
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			const transformedPoint = matrix.transformPoint(positions[pointIndex], positions[pointIndex + 1], positions[pointIndex + 2]);
			const normalX = normalMatrix[0] * normals[pointIndex] + normalMatrix[1] * normals[pointIndex + 1] + normalMatrix[2] * normals[pointIndex + 2];
			const normalY = normalMatrix[3] * normals[pointIndex] + normalMatrix[4] * normals[pointIndex + 1] + normalMatrix[5] * normals[pointIndex + 2];
			const normalZ = normalMatrix[6] * normals[pointIndex] + normalMatrix[7] * normals[pointIndex + 1] + normalMatrix[8] * normals[pointIndex + 2];
			const normalLength = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
			const unitX = normalLength > 0 ? normalX / normalLength : 0;
			const unitY = normalLength > 0 ? normalY / normalLength : 1;
			const unitZ = normalLength > 0 ? normalZ / normalLength : 0;
			this.#vertices.push(transformedPoint.x, transformedPoint.y, transformedPoint.z, unitX, unitY, unitZ, color[0], color[1], color[2], glow, unlit, 0, 0, 0, 0);
		}
		this.pushUvValues(uvs, positions.length / 3);
		this.pushUv1Values(uvs1, positions.length / 3);
		for (const index of indices) {
			this.#indices.push(startIndex + index);
		}
		this.pushSkinValues(this.#skinValues, joints, weights, positions.length / 3, startIndex);
	}

	//==============================================================================
	// 받은 모형의 바깥선 껍데기 담기. (이미 부풀린 것, 감기는 그대로)
	//==============================================================================
	/**
	 * @param { Float32Array } positions - 이미 부풀린 껍데기의 꼭짓점마다 [x, y, z].
	 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋. (감기는 그대로 담는다)
	 * @param { Matrix4 } matrix - 꼭짓점에 곱할 행렬.
	 * @param { ArrayLike<number> | null } joints - 꼭짓점마다 뼈대 번호 넷. (없으면 null)
	 * @param { ArrayLike<number> | null } weights - 꼭짓점마다 무게 넷. (없으면 null)
	 * @example <caption>미리 부풀린 껍데기를 그대로 담기</caption>
	 * import { MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const body = createFacetedChunkGeometry(0.5, [1], [1, 1, 1]);
	 * const shell = createFacetedChunkGeometry(0.53, [1], [1, 1, 1]);
	 * builder.addTriangles(new Float32Array(body.positions), new Float32Array(body.normals), body.indices, Matrix4.createIdentity(), [0.6, 0.8, 1], 0, false, null, null);
	 * builder.addOutlineTriangles(new Float32Array(shell.positions), shell.indices, Matrix4.createIdentity(), null, null);
	 */
	addOutlineTriangles(positions, indices, matrix, joints, weights) {
		const startIndex = this.#outlinePositions.length / 3;
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			const transformedPoint = matrix.transformPoint(positions[pointIndex], positions[pointIndex + 1], positions[pointIndex + 2]);
			this.#outlinePositions.push(transformedPoint.x, transformedPoint.y, transformedPoint.z);
			this.#outlineBasePositions.push(transformedPoint.x, transformedPoint.y, transformedPoint.z);
		}
		for (const index of indices) {
			this.#outlineIndices.push(startIndex + index);
		}
		this.pushSkinValues(this.#outlineSkinValues, joints, weights, positions.length / 3, startIndex);
		this.pushOutlineVertexValues(null, null, null, positions.length / 3);
	}

	//==============================================================================
	// 받은 모형의 몸으로 바깥선 껍데기 짓기. (addPart 의 바깥선과 같은 셈, 감기는 그대로, 뼈대 번호와 무게는 몸의 것 그대로)
	//   - 여러 프리미티브를 이어 붙여 한 번에 넘기면 프리미티브 사이의 같은 자리 점도 함께 민다.
	//   - widthScales 를 주면 점마다 미는 길이에 곱한다. (꼭짓점마다 바깥선 굵기, lilToon 의 꼭짓점 색 A 를 굵기로 쓰는 것, 길티기어 Xrd 와 붕괴3rd 의 꼭짓점 색 바깥선)
	//     짓기 때 곱하니 셰이더 비용이 없다. 같은 자리의 점(이음매)에 다른 배를 주면 그 자리에서 껍데기가 갈라진다. GLB 는 readGlbArrays 의 outlineWidthFromVertexColor 로 COLOR_0 의 알파를 넘긴다.
	//   - vertexData 를 주면 껍데기 점마다 몸의 색, UV, 깊이 밀기를 담는다. (툰 렌더러의 outlineBaseColorBlend, outlineWidthTexture, outlineColorTexture, outlineVertexDepthScale 이 읽는다, 주지 않으면 색은 흰색, UV 와 깊이 밀기는 0)
	//     GLB 는 readGlbArrays 가 재질 색과 TEXCOORD_0 을, outlineDepthFromVertexColor 를 주면 COLOR_0 의 그 채널 x outlineDepthScale 을 넘긴다.
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } positions - 몸의 꼭짓점마다 [x, y, z].
	 * @param { ArrayLike<number> } normals - 몸의 꼭짓점마다 [x, y, z] 노멀.
	 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋.
	 * @param { Matrix4 } matrix - 꼭짓점에 곱할 행렬.
	 * @param { number } outlineWidth - 껍데기 굵기. (행렬을 곱한 뒤의 길이)
	 * @param { ArrayLike<number> | null } joints - 꼭짓점마다 뼈대 번호 넷. (없으면 null)
	 * @param { ArrayLike<number> | null } weights - 꼭짓점마다 무게 넷. (없으면 null)
	 * @param { ArrayLike<number> | null } [widthScales] - 꼭짓점마다 굵기 배 하나. (없으면 null, 모두 1)
	 * @param { object | null } [vertexData] - { colors, uvs, depthOffsets } 껍데기 점마다 담을 값. (없으면 null)
	 *   colors 는 꼭짓점마다 sRGB [r, g, b] 를 잇댄 것이나 모든 점에 같은 [r, g, b] 하나, uvs 는 꼭짓점마다 둘, depthOffsets 는 꼭짓점마다 카메라에서 먼 쪽으로 밀 월드 길이 하나다. (모자라면 그 칸을 담지 않는다)
	 * @example <caption>받은 몸으로 같은 굵기의 껍데기 짓기</caption>
	 * import { MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const body = createFacetedChunkGeometry(0.5, [1, 0.9, 1.1], [1, 0.8, 1]);
	 * const matrix = Matrix4.createTranslation(0, 0.4, 0);
	 * builder.addTriangles(new Float32Array(body.positions), new Float32Array(body.normals), body.indices, matrix, [0.6, 0.55, 0.5], 0, false, null, null);
	 * builder.addTriangleShell(body.positions, body.normals, body.indices, matrix, 0.02, null, null);
	 * @example <caption>꼭짓점마다 굵기 배를 주어 위로 갈수록 가는 껍데기 짓기</caption>
	 * import { MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const body = createFacetedChunkGeometry(0.5, [1, 0.9, 1.1], [1, 0.8, 1]);
	 * const widthScales = [];
	 * for (let pointIndex = 1; pointIndex < body.positions.length; pointIndex += 3) {
	 * 	widthScales.push(Math.min(1, Math.max(0, 0.5 - body.positions[pointIndex])));
	 * }
	 * builder.addTriangles(new Float32Array(body.positions), new Float32Array(body.normals), body.indices, Matrix4.createIdentity(), [0.6, 0.55, 0.5], 0, false, null, null);
	 * builder.addTriangleShell(body.positions, body.normals, body.indices, Matrix4.createIdentity(), 0.03, null, null, widthScales);
	 * @example <caption>몸의 색과 UV 를 베끼고 아래쪽 점만 깊이로 민 껍데기 짓기</caption>
	 * import { MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * const body = createFacetedChunkGeometry(0.5, [1, 0.9, 1.1], [1, 0.8, 1]);
	 * const depthOffsets = [];
	 * for (let pointIndex = 1; pointIndex < body.positions.length; pointIndex += 3) {
	 * 	depthOffsets.push(body.positions[pointIndex] < 0 ? 0.05 : 0);
	 * }
	 * builder.addTriangles(new Float32Array(body.positions), new Float32Array(body.normals), body.indices, Matrix4.createIdentity(), [0.6, 0.55, 0.5], 0, false, null, null);
	 * builder.addTriangleShell(body.positions, body.normals, body.indices, Matrix4.createIdentity(), 0.03, null, null, null, { colors: [0.6, 0.55, 0.5], depthOffsets: depthOffsets });
	 * if (builder.readArrays().outlineDepthData.length !== body.positions.length / 3) {
	 * 	throw new Error("outline depth data is missing");
	 * }
	 */
	addTriangleShell(positions, normals, indices, matrix, outlineWidth, joints, weights, widthScales = null, vertexData = null) {
		const elements = matrix.getElements();
		const normalMatrix = this.readNormalMatrix(elements);
		const worldPositions = [];
		const worldNormals = [];
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			const transformedPoint = matrix.transformPoint(positions[pointIndex], positions[pointIndex + 1], positions[pointIndex + 2]);
			const normalX = normalMatrix[0] * normals[pointIndex] + normalMatrix[1] * normals[pointIndex + 1] + normalMatrix[2] * normals[pointIndex + 2];
			const normalY = normalMatrix[3] * normals[pointIndex] + normalMatrix[4] * normals[pointIndex + 1] + normalMatrix[5] * normals[pointIndex + 2];
			const normalZ = normalMatrix[6] * normals[pointIndex] + normalMatrix[7] * normals[pointIndex + 1] + normalMatrix[8] * normals[pointIndex + 2];
			const normalLength = System.Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
			const unitX = normalLength > 0 ? normalX / normalLength : 0;
			const unitY = normalLength > 0 ? normalY / normalLength : 1;
			const unitZ = normalLength > 0 ? normalZ / normalLength : 0;
			worldPositions.push(transformedPoint.x, transformedPoint.y, transformedPoint.z);
			worldNormals.push(unitX, unitY, unitZ);
		}
		const offsets = this.readOutlineOffsets(worldPositions, worldNormals, outlineWidth);
		if (widthScales !== null) {
			for (let pointIndex = 0; pointIndex < offsets.length; pointIndex += 3) {
				const widthScale = pointIndex / 3 < widthScales.length ? widthScales[pointIndex / 3] : 1;
				offsets[pointIndex] *= widthScale;
				offsets[pointIndex + 1] *= widthScale;
				offsets[pointIndex + 2] *= widthScale;
			}
		}
		const startIndex = this.#outlinePositions.length / 3;
		for (let pointIndex = 0; pointIndex < worldPositions.length; pointIndex += 3) {
			const pointX = worldPositions[pointIndex] + offsets[pointIndex];
			const pointY = worldPositions[pointIndex + 1] + offsets[pointIndex + 1];
			const pointZ = worldPositions[pointIndex + 2] + offsets[pointIndex + 2];
			this.#outlinePositions.push(pointX, pointY, pointZ);
			this.#outlineBasePositions.push(worldPositions[pointIndex], worldPositions[pointIndex + 1], worldPositions[pointIndex + 2]);
		}
		this.pushShellTriangles(this.#outlineIndices, indices, null, startIndex, worldPositions, offsets);
		this.pushSkinValues(this.#outlineSkinValues, joints, weights, positions.length / 3, startIndex);
		const vertexCount = positions.length / 3;
		const readValues = (values, size) => {
			return vertexData !== null && values !== undefined && values !== null && values.length >= vertexCount * size ? values : null;
		};
		const colors = vertexData !== null && vertexData.colors !== undefined && vertexData.colors !== null && vertexData.colors.length === 3 ? vertexData.colors : readValues(vertexData !== null ? vertexData.colors : null, 3);
		this.pushOutlineVertexValues(colors, readValues(vertexData !== null ? vertexData.uvs : null, 2), readValues(vertexData !== null ? vertexData.depthOffsets : null, 1), vertexCount);
	}

	//==============================================================================
	// 방금 담은 바깥선 껍데기 점들의 꼭짓점 색, 텍스처 좌표, 깊이 밀기 담기. (껍데기 자리를 담은 뒤 부른다)
	// - 색은 모든 껍데기 점에 담는다. (colors 가 null 이면 흰색, 셋이면 모든 점에 같은 색, 아니면 점마다 셋)
	// - 텍스처 좌표와 깊이 밀기는 준 껍데기가 있을 때만 담는다. (값이 null 이고 칸이 비면 아무것도 하지 않는다, 앞 점의 빈자리는 0)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> | null } colors - sRGB 색. (null, [r, g, b] 하나, 점마다 셋)
	 * @param { ArrayLike<number> | null } uvs - 점마다 텍스처 좌표 둘. (없으면 null)
	 * @param { ArrayLike<number> | null } depthOffsets - 점마다 깊이 밀기 하나. (없으면 null)
	 * @param { number } vertexCount - 방금 담은 껍데기 점 수.
	 * @private
	 */
	pushOutlineVertexValues(colors, uvs, depthOffsets, vertexCount) {
		const isSingleColor = colors !== null && colors.length === 3;
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const offset = isSingleColor ? 0 : vertexIndex * 3;
			if (colors !== null && offset + 2 < colors.length) {
				this.#outlineColorValues.push(colors[offset], colors[offset + 1], colors[offset + 2]);
			}
			else {
				this.#outlineColorValues.push(1, 1, 1);
			}
		}
		const startVertex = this.#outlinePositions.length / 3 - vertexCount;
		const pushLazyValues = (target, values, size) => {
			if (values === null && target.length === 0) {
				return;
			}
			while (target.length < startVertex * size) {
				target.push(0);
			}
			for (let valueIndex = 0; valueIndex < vertexCount * size; ++valueIndex) {
				target.push(values !== null && valueIndex < values.length ? values[valueIndex] : 0);
			}
		};
		pushLazyValues(this.#outlineUvValues, uvs, 2);
		pushLazyValues(this.#outlineDepthValues, depthOffsets, 1);
	}

	//==============================================================================
	// 방금 담은 꼭짓점들의 텍스처 좌표 담기. (uvs 가 null 이면 UV 가 이미 있을 때만 0 으로 채운다, 앞 꼭짓점의 빈자리도 0 으로)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> | null } uvs - 꼭짓점마다 텍스처 좌표 둘. (없으면 null)
	 * @param { number } vertexCount 방금 담은 꼭짓점 수.
	 */
	pushUvValues(uvs, vertexCount) {
		this.pushUvTarget(this.#uvValues, uvs, vertexCount);
	}

	//==============================================================================
	// 방금 담은 꼭짓점들의 2 번 텍스처 좌표 담기. (pushUvValues 와 같은 꼴)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> | null } uvs1 - 꼭짓점마다 2 번 텍스처 좌표 둘. (없으면 null)
	 * @param { number } vertexCount - 방금 담은 꼭짓점 수.
	 */
	pushUv1Values(uvs1, vertexCount) {
		this.pushUvTarget(this.#uv1Values, uvs1, vertexCount);
	}

	//==============================================================================
	// 텍스처 좌표 칸에 담기. (값이 null 이고 칸이 비면 아무것도 하지 않는다, 앞 꼭짓점의 빈자리는 0)
	//==============================================================================
	/**
	 * @param { Array<number> } target - 담을 칸.
	 * @param { ArrayLike<number> | null } uvs - 꼭짓점마다 둘. (없으면 null)
	 * @param { number } vertexCount - 방금 담은 꼭짓점 수.
	 */
	pushUvTarget(target, uvs, vertexCount) {
		if (uvs === null && target.length === 0) {
			return;
		}
		const startVertex = this.#vertices.length / VERTEX_FLOAT_COUNT - vertexCount;
		while (target.length < startVertex * 2) {
			target.push(0);
		}
		for (let valueIndex = 0; valueIndex < vertexCount * 2; ++valueIndex) {
			const value = uvs !== null && valueIndex < uvs.length ? uvs[valueIndex] : 0;
			target.push(value);
		}
	}

	//==============================================================================
	// 재질 범위 담기. ({ name, indexStart, indexCount, ... } 몸의 꼭짓점 번호 자리, GLB 읽기가 프리미티브마다 담음)
	//==============================================================================
	/**
	 * @param { object } materialRange - { name, indexStart, indexCount, ... } 몸의 꼭짓점 번호 자리. (readArrays 의 materialRanges 에 복사해 담긴다)
	 * @example <caption>부위 하나를 이름 붙인 재질 범위로 담기</caption>
	 * import { MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#909090");
	 * const screenStart = builder.getIndexCount();
	 * builder.addPart(createBoxGeometry(0.6, 0.4, 0.02), Matrix4.createTranslation(0, 0.1, 0.51), "#102030", { hasOutline: false });
	 * builder.addMaterialRange({ name: "screen", indexStart: screenStart, indexCount: builder.getIndexCount() - screenStart, extras: {} });
	 * const screenRange = builder.readArrays().materialRanges.find((materialRange) => materialRange.name === "screen");
	 */
	addMaterialRange(materialRange) {
		this.#materialRanges.push(materialRange);
	}

	//==============================================================================
	// 뼈대 번호와 무게 담기. (뼈대가 없으면 담지 않음, 뼈대 없이 담은 앞 꼭짓점의 빈자리는 0)
	//==============================================================================
	/**
	 * @param { Array<number> } target - 담을 곳. (몸이나 바깥선의 뼈대 값)
	 * @param { ArrayLike<number> | null } joints - 꼭짓점마다 뼈대 번호 넷. (없으면 담지 않음)
	 * @param { ArrayLike<number> | null } weights - 꼭짓점마다 무게 넷. (없으면 담지 않음)
	 * @param { number } vertexCount - 담을 꼭짓점 수.
	 * @param { number } [startIndex] - 담을 첫 꼭짓점의 번호. (기본 0, 앞의 빈자리를 채울 만큼)
	 */
	pushSkinValues(target, joints, weights, vertexCount, startIndex = 0) {
		if (joints === null || weights === null) {
			return;
		}
		while (target.length < startIndex * SKIN_FLOAT_COUNT) {
			target.push(0);
		}
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const offset = vertexIndex * 4;
			target.push(joints[offset], joints[offset + 1], joints[offset + 2], joints[offset + 3], weights[offset], weights[offset + 1], weights[offset + 2], weights[offset + 3]);
		}
	}

	//==============================================================================
	// 다 지은 배열. ({ vertexData, indexData, outlineVertexData, outlineIndexData, outlineBaseData })
	//==============================================================================
	/**
	 * @returns { object } { vertexData, indexData, outlineVertexData, outlineIndexData, outlineBaseData, outlineColorData, outlineDepthData, outlineUvData, skinData, outlineSkinData, skeleton, uvData, uv1Data, materialRanges, morphTargets, morphWeights, morphVertexRange, outlineMorphTargets, outlineMorphVertexRange }
	 *   outlineColorData 는 껍데기 점마다 sRGB 색 셋, outlineUvData 는 점마다 텍스처 좌표 둘(UV 가 있는 껍데기가 없으면 빈 배열), outlineDepthData 는 점마다 깊이 밀기 하나(준 껍데기가 없으면 빈 배열)다.
	 *   morphTargets 는 [{ name, positionDeltas, normalDeltas }] (델타는 morphVertexRange [첫 꼭짓점, 수] 의 꼭짓점마다 x, y, z, 노멀 델타가 없으면 null), morphWeights 는 타깃마다의 기본 가중치다.
	 *   outlineMorphTargets 는 같은 차례의 껍데기 타깃(위치 델타만, outlineMorphVertexRange)이다. 모프 타깃을 담지 않았으면 빈 배열과 [0, 0] 이다.
	 * @example <caption>지은 배열을 툰 렌더러에 올리기</caption>
	 * import { ToonRenderer, MeshBuilder, createTorusGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createTorusGeometry(0.4, 0.1, 10, 24), Matrix4.createIdentity(), "#e08060");
	 * const arrays = builder.readArrays();
	 * const mesh = builder.isEmpty() ? null : renderer.createMesh(arrays);
	 */
	readArrays() {
		const vertexCount = this.#vertices.length / VERTEX_FLOAT_COUNT;
		const uvData = new System.Float32Array(this.#uvValues.length > 0 ? vertexCount * 2 : 0);
		uvData.set(this.#uvValues.slice(0, uvData.length));
		const uv1Data = new System.Float32Array(this.#uv1Values.length > 0 ? vertexCount * 2 : 0);
		uv1Data.set(this.#uv1Values.slice(0, uv1Data.length));
		const outlineVertexCount = this.#outlinePositions.length / 3;
		const outlineUvData = new System.Float32Array(this.#outlineUvValues.length > 0 ? outlineVertexCount * 2 : 0);
		outlineUvData.set(this.#outlineUvValues.slice(0, outlineUvData.length));
		const outlineDepthData = new System.Float32Array(this.#outlineDepthValues.length > 0 ? outlineVertexCount : 0);
		outlineDepthData.set(this.#outlineDepthValues.slice(0, outlineDepthData.length));
		const skinData = new System.Float32Array(this.#skinValues.length > 0 ? vertexCount * SKIN_FLOAT_COUNT : 0);
		skinData.set(this.#skinValues);
		const outlineSkinData = new System.Float32Array(this.#outlineSkinValues.length > 0 ? outlineVertexCount * SKIN_FLOAT_COUNT : 0);
		outlineSkinData.set(this.#outlineSkinValues);
		const morphArrays = this.readMorphArrays();
		return {
			vertexData: new System.Float32Array(this.#vertices),
			indexData: new System.Uint32Array(this.#indices),
			outlineVertexData: new System.Float32Array(this.#outlinePositions),
			outlineIndexData: new System.Uint32Array(this.#outlineIndices),
			outlineBaseData: new System.Float32Array(this.#outlineBasePositions),
			outlineColorData: new System.Float32Array(this.#outlineColorValues),
			outlineDepthData: outlineDepthData,
			outlineUvData: outlineUvData,
			skinData: skinData,
			outlineSkinData: outlineSkinData,
			skeleton: null,
			uvData: uvData,
			uv1Data: uv1Data,
			materialRanges: this.#materialRanges.map((materialRange) => {
				return System.Object.assign({}, materialRange);
			}),
			morphTargets: morphArrays.morphTargets,
			morphWeights: morphArrays.morphWeights,
			morphVertexRange: morphArrays.morphVertexRange,
			outlineMorphTargets: morphArrays.outlineMorphTargets,
			outlineMorphVertexRange: morphArrays.outlineMorphVertexRange,
		};
	}

	//==============================================================================
	// 노멀에 곱할 3x3. (행렬 왼쪽 위 3x3 의 역의 전치, 행 차례)
	//==============================================================================
	/**
	 * @param { Float32Array } elements Matrix4 의 수.
	 * @returns { Array<number> } 노멀에 곱할 3x3 의 수 9. (행 차례, 행렬식이 0 에 가까우면 단위 행렬)
	 */
	readNormalMatrix(elements) {
		const m00 = elements[0];
		const m10 = elements[1];
		const m20 = elements[2];
		const m01 = elements[4];
		const m11 = elements[5];
		const m21 = elements[6];
		const m02 = elements[8];
		const m12 = elements[9];
		const m22 = elements[10];
		const cofactor00 = m11 * m22 - m12 * m21;
		const cofactor01 = m12 * m20 - m10 * m22;
		const cofactor02 = m10 * m21 - m11 * m20;
		const determinant = m00 * cofactor00 + m01 * cofactor01 + m02 * cofactor02;
		if (System.Math.abs(determinant) < 1e-20) {
			return [1, 0, 0, 0, 1, 0, 0, 0, 1];
		}
		const inverseDeterminant = 1 / determinant;
		// 역행렬의 전치는 여인수 행렬을 행렬식으로 나눈 것이다.
		return [
			cofactor00 * inverseDeterminant,
			cofactor01 * inverseDeterminant,
			cofactor02 * inverseDeterminant,
			(m02 * m21 - m01 * m22) * inverseDeterminant,
			(m00 * m22 - m02 * m20) * inverseDeterminant,
			(m01 * m20 - m00 * m21) * inverseDeterminant,
			(m01 * m12 - m02 * m11) * inverseDeterminant,
			(m02 * m10 - m00 * m12) * inverseDeterminant,
			(m00 * m11 - m01 * m10) * inverseDeterminant,
		];
	}

	//==============================================================================
	// 삼각형마다 감기를 뒤집을지. (면 노멀이 꼭짓점 노멀의 합과 반대면 뒤집음)
	//==============================================================================
	/**
	 * @param { Array<number> } indices - 삼각형마다 꼭짓점 번호 셋.
	 * @param { Array<number> } worldPositions - 행렬을 곱한 꼭짓점 자리. (3 씩)
	 * @param { Array<number> } worldNormals - 행렬을 곱한 단위 노멀. (3 씩)
	 * @returns { Array<boolean> } 삼각형마다 뒤집을지.
	 */
	readTriangleFlips(indices, worldPositions, worldNormals) {
		const flips = [];
		for (let triangleIndex = 0; triangleIndex < indices.length; triangleIndex += 3) {
			const first = indices[triangleIndex] * 3;
			const second = indices[triangleIndex + 1] * 3;
			const third = indices[triangleIndex + 2] * 3;
			const firstEdgeX = worldPositions[second] - worldPositions[first];
			const firstEdgeY = worldPositions[second + 1] - worldPositions[first + 1];
			const firstEdgeZ = worldPositions[second + 2] - worldPositions[first + 2];
			const secondEdgeX = worldPositions[third] - worldPositions[first];
			const secondEdgeY = worldPositions[third + 1] - worldPositions[first + 1];
			const secondEdgeZ = worldPositions[third + 2] - worldPositions[first + 2];
			const faceNormalX = firstEdgeY * secondEdgeZ - firstEdgeZ * secondEdgeY;
			const faceNormalY = firstEdgeZ * secondEdgeX - firstEdgeX * secondEdgeZ;
			const faceNormalZ = firstEdgeX * secondEdgeY - firstEdgeY * secondEdgeX;
			const area = faceNormalX * faceNormalX + faceNormalY * faceNormalY + faceNormalZ * faceNormalZ;
			if (area < DEGENERATE_AREA) {
				flips.push(false);
				continue;
			}
			const normalSumX = worldNormals[first] + worldNormals[second] + worldNormals[third];
			const normalSumY = worldNormals[first + 1] + worldNormals[second + 1] + worldNormals[third + 1];
			const normalSumZ = worldNormals[first + 2] + worldNormals[second + 2] + worldNormals[third + 2];
			flips.push(faceNormalX * normalSumX + faceNormalY * normalSumY + faceNormalZ * normalSumZ < 0);
		}
		return flips;
	}

	//==============================================================================
	// 삼각형 담기. (뒤집을 것은 둘째와 셋째를 바꿈)
	//==============================================================================
	/**
	 * @param { Array<number> } target - 담을 꼭짓점 번호 배열.
	 * @param { Array<number> } indices - 도형의 삼각형마다 꼭짓점 번호 셋.
	 * @param { Array<boolean> } flips - 삼각형마다 뒤집을지. (readTriangleFlips)
	 * @param { number } startIndex - 번호에 더할 첫 꼭짓점 차례.
	 */
	pushTriangles(target, indices, flips, startIndex) {
		for (let triangleIndex = 0; triangleIndex < indices.length; triangleIndex += 3) {
			const first = startIndex + indices[triangleIndex];
			const second = startIndex + indices[triangleIndex + 1];
			const third = startIndex + indices[triangleIndex + 2];
			if (flips[triangleIndex / 3]) {
				target.push(first, third, second);
			}
			else {
				target.push(first, second, third);
			}
		}
	}

	//==============================================================================
	// 바깥선 껍데기의 삼각형 담기. (뒤집을 것은 둘째와 셋째를 바꾸고, 밀고 나서 면이 뒤집힌 삼각형은 뺌)
	//   - 오목한 곳(몸과 바닥판이 이어진 곳)에서 굵기보다 좁게 굽은 면은 밀면 껍데기가 접혀 면이 뒤집힌다.
	//     뒤집힌 면은 카메라 쪽을 뒷면으로 보여, 깊이와 함께 나중에 그리는 껍데기(건물, 바위)에서는 몸 위에 짙은 줄로 비친다.
	//==============================================================================
	/**
	 * @param { Array<number> } target - 담을 껍데기 꼭짓점 번호 배열.
	 * @param { ArrayLike<number> } indices - 삼각형마다 꼭짓점 번호 셋.
	 * @param { Array<boolean> | null } flips 없으면 감기 그대로.
	 * @param { number } startIndex - 번호에 더할 첫 껍데기 꼭짓점 차례.
	 * @param { Array<number> } worldPositions 밀기 전의 점.
	 * @param { Array<number> } offsets 점마다 민 만큼.
	 */
	pushShellTriangles(target, indices, flips, startIndex, worldPositions, offsets) {
		const readFaceNormal = (first, second, third, isOffset) => {
			const pointValue = (pointIndex, axis) => {
				return worldPositions[pointIndex * 3 + axis] + (isOffset ? offsets[pointIndex * 3 + axis] : 0);
			};
			const firstEdgeX = pointValue(second, 0) - pointValue(first, 0);
			const firstEdgeY = pointValue(second, 1) - pointValue(first, 1);
			const firstEdgeZ = pointValue(second, 2) - pointValue(first, 2);
			const secondEdgeX = pointValue(third, 0) - pointValue(first, 0);
			const secondEdgeY = pointValue(third, 1) - pointValue(first, 1);
			const secondEdgeZ = pointValue(third, 2) - pointValue(first, 2);
			return [firstEdgeY * secondEdgeZ - firstEdgeZ * secondEdgeY, firstEdgeZ * secondEdgeX - firstEdgeX * secondEdgeZ, firstEdgeX * secondEdgeY - firstEdgeY * secondEdgeX];
		};
		for (let triangleIndex = 0; triangleIndex < indices.length; triangleIndex += 3) {
			const first = indices[triangleIndex];
			const second = indices[triangleIndex + 1];
			const third = indices[triangleIndex + 2];
			const bodyNormal = readFaceNormal(first, second, third, false);
			const shellNormal = readFaceNormal(first, second, third, true);
			const bodyArea = bodyNormal[0] * bodyNormal[0] + bodyNormal[1] * bodyNormal[1] + bodyNormal[2] * bodyNormal[2];
			const facing = bodyNormal[0] * shellNormal[0] + bodyNormal[1] * shellNormal[1] + bodyNormal[2] * shellNormal[2];
			if (bodyArea >= DEGENERATE_AREA && facing <= 0) {
				continue;
			}
			const isFlipped = flips !== null && flips[triangleIndex / 3];
			if (isFlipped) {
				target.push(startIndex + first, startIndex + third, startIndex + second);
			}
			else {
				target.push(startIndex + first, startIndex + second, startIndex + third);
			}
		}
	}

	//==============================================================================
	// 바깥선 껍데기의 점마다 밀어낼 만큼. (점마다 [x, y, z], 자리가 같은 점끼리 함께 밂)
	//   - 같은 자리의 점(날카로운 모서리, 이음매, 극)은 서로 다른 법선을 한 번씩 더한 쪽으로 함께 밀어 껍데기가 벌어지지 않게 한다.
	//   - 모서리에서는 맞닿은 면마다 굵기만큼 떨어지게 더 민다. (그 쪽과 면 법선의 가장 작은 코사인으로 나눔)
	//     뾰족한 끝(원뿔 꼭대기)이 너무 튀지 않게 그 코사인은 MINIMUM_OUTLINE_MITER_COSINE 밑으로 내리지 않는다.
	//==============================================================================
	/**
	 * @param { Array<number> } worldPositions - 행렬을 곱한 꼭짓점 자리. (3 씩)
	 * @param { Array<number> } worldNormals 단위 법선.
	 * @param { number } outlineWidth - 껍데기 굵기.
	 * @returns { Array<number> } 점마다 밀어낼 [x, y, z]. (3 씩)
	 */
	readOutlineOffsets(worldPositions, worldNormals, outlineWidth) {
		const pointKeys = [];
		const pointNormals = new System.Map();
		for (let pointIndex = 0; pointIndex < worldPositions.length; pointIndex += 3) {
			const pointKey = System.Math.round(worldPositions[pointIndex] * 10000) + "," + System.Math.round(worldPositions[pointIndex + 1] * 10000) + "," + System.Math.round(worldPositions[pointIndex + 2] * 10000);
			const normalX = worldNormals[pointIndex];
			const normalY = worldNormals[pointIndex + 1];
			const normalZ = worldNormals[pointIndex + 2];
			const normalKey = System.Math.round(normalX * 1000) + "," + System.Math.round(normalY * 1000) + "," + System.Math.round(normalZ * 1000);
			pointKeys.push(pointKey);
			let entry = pointNormals.get(pointKey);
			if (entry === undefined) {
				entry = { normalKeys: [], normals: [] };
				pointNormals.set(pointKey, entry);
			}
			if (entry.normalKeys.includes(normalKey)) {
				continue;
			}
			entry.normalKeys.push(normalKey);
			entry.normals.push([normalX, normalY, normalZ]);
		}
		const pointOffsets = new System.Map();
		for (const [pointKey, entry] of pointNormals) {
			const sum = [0, 0, 0];
			for (const normal of entry.normals) {
				sum[0] += normal[0];
				sum[1] += normal[1];
				sum[2] += normal[2];
			}
			const sumLength = System.Math.sqrt(sum[0] * sum[0] + sum[1] * sum[1] + sum[2] * sum[2]);
			if (sumLength <= 0) {
				pointOffsets.set(pointKey, null);
				continue;
			}
			const direction = [sum[0] / sumLength, sum[1] / sumLength, sum[2] / sumLength];
			let minimumCosine = 1;
			for (const normal of entry.normals) {
				const cosine = direction[0] * normal[0] + direction[1] * normal[1] + direction[2] * normal[2];
				minimumCosine = System.Math.min(minimumCosine, cosine);
			}
			const distance = outlineWidth / System.Math.max(minimumCosine, MINIMUM_OUTLINE_MITER_COSINE);
			pointOffsets.set(pointKey, [direction[0] * distance, direction[1] * distance, direction[2] * distance]);
		}
		const offsets = [];
		for (let pointIndex = 0; pointIndex < worldPositions.length; pointIndex += 3) {
			const pointKey = pointKeys[pointIndex / 3];
			const offset = pointOffsets.get(pointKey);
			if (offset === null) {
				// 맞선 법선이 서로 지워진 점은 제 법선 쪽으로 민다.
				offsets.push(worldNormals[pointIndex] * outlineWidth, worldNormals[pointIndex + 1] * outlineWidth, worldNormals[pointIndex + 2] * outlineWidth);
				continue;
			}
			offsets.push(offset[0], offset[1], offset[2]);
		}
		return offsets;
	}

	//==============================================================================
	// 도형의 둘레 반지름. (상자 가운데에서 가장 먼 점까지)
	//==============================================================================
	/**
	 * @param { Array<number> } positions - 꼭짓점 자리. (3 씩)
	 * @returns { number } 감싸는 상자 가운데에서 가장 먼 점까지의 거리.
	 */
	readBoundingRadius(positions) {
		const minimum = [System.Infinity, System.Infinity, System.Infinity];
		const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			for (let axisIndex = 0; axisIndex < 3; ++axisIndex) {
				minimum[axisIndex] = System.Math.min(minimum[axisIndex], positions[pointIndex + axisIndex]);
				maximum[axisIndex] = System.Math.max(maximum[axisIndex], positions[pointIndex + axisIndex]);
			}
		}
		const center = [(minimum[0] + maximum[0]) * 0.5, (minimum[1] + maximum[1]) * 0.5, (minimum[2] + maximum[2]) * 0.5];
		let radius = 0;
		for (let pointIndex = 0; pointIndex < positions.length; pointIndex += 3) {
			const distance = System.Math.hypot(positions[pointIndex] - center[0], positions[pointIndex + 1] - center[1], positions[pointIndex + 2] - center[2]);
			radius = System.Math.max(radius, distance);
		}
		return radius;
	}

	//==============================================================================
	// 행렬의 가장 큰 크기. (세 축의 길이 가운데 큰 것)
	//==============================================================================
	/**
	 * @param { Float32Array } elements - Matrix4 의 수.
	 * @returns { number } 세 축 길이 가운데 가장 큰 것.
	 */
	readMaximumScale(elements) {
		const scaleX = System.Math.sqrt(elements[0] * elements[0] + elements[1] * elements[1] + elements[2] * elements[2]);
		const scaleY = System.Math.sqrt(elements[4] * elements[4] + elements[5] * elements[5] + elements[6] * elements[6]);
		const scaleZ = System.Math.sqrt(elements[8] * elements[8] + elements[9] * elements[9] + elements[10] * elements[10]);
		return System.Math.max(scaleX, scaleY, scaleZ);
	}

	//==============================================================================
	// 지어 둔 배열 여럿을 옮겨 한 배열로 잇기. (움직이지 않는 조각을 한 메시로, 돌리거나 키우지 않음)
	// - 조각마다 { arrays: readArrays 나 readGlbArrays 의 결과, offset: [x, y, z] (없으면 옮기지 않음) }.
	//   자리에 옮김을 더하고 번호에 앞 조각의 꼭짓점 수를 더한다. 바깥선 껍데기와 안쪽 범위(innerOutlineRanges, innerBodyRanges)도 같이 옮겨 잇는다.
	//   껍데기의 꼭짓점 색, 텍스처 좌표, 깊이 밀기(outlineColorData, outlineUvData, outlineDepthData)도 잇는다. (없는 조각의 점은 색이 흰색, 텍스처 좌표와 깊이 밀기는 0)
	// - 뼈대는 잇지 않는다. 뼈대가 있는 조각도 쉬는 자세 그대로 움직이지 않는 몸이 된다. 모프 타깃도 잇지 않는다. (쉬는 모양 그대로)
	//==============================================================================
	/**
	 * @static
	 * @param { Array<object> } pieces { arrays, offset }
	 * @returns { object } readArrays 의 꼴.
	 * @example <caption>바위 조각 셋을 옮겨 한 메시로 잇기</caption>
	 * import { ToonRenderer, MeshBuilder, createFacetedChunkGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createFacetedChunkGeometry(0.4, [1, 0.8, 1.1, 0.9], [1, 0.7, 1]), Matrix4.createIdentity(), "#8a8070");
	 * const rockArrays = builder.readArrays();
	 * const pieces = [{ arrays: rockArrays, offset: [0, 0, 0] }, { arrays: rockArrays, offset: [1.2, 0, 0.3] }, { arrays: rockArrays, offset: [-0.8, 0, 1] }];
	 * const combinedArrays = MeshBuilder.combine(pieces);
	 * const rocksMesh = renderer.createMesh(combinedArrays);
	 */
	static combine(pieces) {
		let vertexFloatCount = 0;
		let indexCount = 0;
		let outlineFloatCount = 0;
		let outlineIndexCount = 0;
		for (const piece of pieces) {
			const arrays = piece.arrays;
			vertexFloatCount += arrays.vertexData.length;
			indexCount += arrays.indexData.length;
			outlineFloatCount += arrays.outlineVertexData.length;
			outlineIndexCount += arrays.outlineIndexData.length;
		}
		const vertexData = new System.Float32Array(vertexFloatCount);
		const indexData = new System.Uint32Array(indexCount);
		const outlineVertexData = new System.Float32Array(outlineFloatCount);
		const outlineBaseData = new System.Float32Array(outlineFloatCount);
		const outlineIndexData = new System.Uint32Array(outlineIndexCount);
		const innerOutlineRanges = [];
		const innerBodyRanges = [];
		const materialRanges = [];
		const hasUv = pieces.some((piece) => {
			return piece.arrays.uvData !== undefined && piece.arrays.uvData !== null && piece.arrays.uvData.length > 0;
		});
		const uvData = new System.Float32Array(hasUv ? vertexFloatCount / VERTEX_FLOAT_COUNT * 2 : 0);
		const hasUv1 = pieces.some((piece) => {
			return piece.arrays.uv1Data !== undefined && piece.arrays.uv1Data !== null && piece.arrays.uv1Data.length > 0;
		});
		const uv1Data = new System.Float32Array(hasUv1 ? vertexFloatCount / VERTEX_FLOAT_COUNT * 2 : 0);
		const isOutlineDataGiven = (data, arrays, size) => {
			return data !== undefined && data !== null && data.length >= arrays.outlineVertexData.length / 3 * size && data.length > 0;
		};
		const outlineColorData = new System.Float32Array(outlineFloatCount).fill(1);
		const hasOutlineUv = pieces.some((piece) => isOutlineDataGiven(piece.arrays.outlineUvData, piece.arrays, 2));
		const outlineUvData = new System.Float32Array(hasOutlineUv ? outlineFloatCount / 3 * 2 : 0);
		const hasOutlineDepth = pieces.some((piece) => isOutlineDataGiven(piece.arrays.outlineDepthData, piece.arrays, 1));
		const outlineDepthData = new System.Float32Array(hasOutlineDepth ? outlineFloatCount / 3 : 0);
		let vertexOffset = 0;
		let indexOffset = 0;
		let outlineOffset = 0;
		let outlineIndexOffset = 0;
		for (const piece of pieces) {
			const arrays = piece.arrays;
			const offset = piece.offset !== undefined && piece.offset !== null ? piece.offset : [0, 0, 0];
			const startVertex = vertexOffset / VERTEX_FLOAT_COUNT;
			vertexData.set(arrays.vertexData, vertexOffset);
			for (let floatIndex = vertexOffset; floatIndex < vertexOffset + arrays.vertexData.length; floatIndex += VERTEX_FLOAT_COUNT) {
				vertexData[floatIndex] += offset[0];
				vertexData[floatIndex + 1] += offset[1];
				vertexData[floatIndex + 2] += offset[2];
			}
			for (let index = 0; index < arrays.indexData.length; ++index) {
				indexData[indexOffset + index] = arrays.indexData[index] + startVertex;
			}
			if (hasUv && arrays.uvData !== undefined && arrays.uvData !== null && arrays.uvData.length > 0) {
				uvData.set(arrays.uvData.subarray(0, System.Math.min(arrays.uvData.length, arrays.vertexData.length / VERTEX_FLOAT_COUNT * 2)), startVertex * 2);
			}
			if (hasUv1 && arrays.uv1Data !== undefined && arrays.uv1Data !== null && arrays.uv1Data.length > 0) {
				uv1Data.set(arrays.uv1Data.subarray(0, System.Math.min(arrays.uv1Data.length, arrays.vertexData.length / VERTEX_FLOAT_COUNT * 2)), startVertex * 2);
			}
			const pieceMaterialRanges = arrays.materialRanges !== undefined ? arrays.materialRanges : [];
			for (const range of pieceMaterialRanges) {
				const combinedRange = System.Object.assign({}, range, { indexStart: range.indexStart + indexOffset });
				if (range.drawOptions !== undefined) {
					combinedRange.drawOptions = System.Object.assign({}, range.drawOptions, { indexStart: combinedRange.indexStart });
					if (range.drawOptions.outlineIndexStart !== undefined) {
						combinedRange.drawOptions.outlineIndexStart = range.drawOptions.outlineIndexStart + outlineIndexOffset;
					}
				}
				materialRanges.push(combinedRange);
			}
			const startOutlineVertex = outlineOffset / 3;
			const pieceOutlineBaseData = arrays.outlineBaseData !== undefined && arrays.outlineBaseData.length === arrays.outlineVertexData.length ? arrays.outlineBaseData : arrays.outlineVertexData;
			outlineVertexData.set(arrays.outlineVertexData, outlineOffset);
			outlineBaseData.set(pieceOutlineBaseData, outlineOffset);
			for (let floatIndex = outlineOffset; floatIndex < outlineOffset + arrays.outlineVertexData.length; floatIndex += 3) {
				for (let axis = 0; axis < 3; ++axis) {
					outlineVertexData[floatIndex + axis] += offset[axis];
					outlineBaseData[floatIndex + axis] += offset[axis];
				}
			}
			for (let index = 0; index < arrays.outlineIndexData.length; ++index) {
				outlineIndexData[outlineIndexOffset + index] = arrays.outlineIndexData[index] + startOutlineVertex;
			}
			const pieceOutlineVertexCount = arrays.outlineVertexData.length / 3;
			if (isOutlineDataGiven(arrays.outlineColorData, arrays, 3)) {
				outlineColorData.set(arrays.outlineColorData.subarray(0, pieceOutlineVertexCount * 3), startOutlineVertex * 3);
			}
			if (hasOutlineUv && isOutlineDataGiven(arrays.outlineUvData, arrays, 2)) {
				outlineUvData.set(arrays.outlineUvData.subarray(0, pieceOutlineVertexCount * 2), startOutlineVertex * 2);
			}
			if (hasOutlineDepth && isOutlineDataGiven(arrays.outlineDepthData, arrays, 1)) {
				outlineDepthData.set(arrays.outlineDepthData.subarray(0, pieceOutlineVertexCount), startOutlineVertex);
			}
			const pieceInnerOutlineRanges = arrays.innerOutlineRanges !== undefined ? arrays.innerOutlineRanges : [];
			for (const range of pieceInnerOutlineRanges) {
				innerOutlineRanges.push({ start: range.start + outlineIndexOffset, count: range.count });
			}
			const pieceInnerBodyRanges = arrays.innerBodyRanges !== undefined ? arrays.innerBodyRanges : [];
			for (const range of pieceInnerBodyRanges) {
				innerBodyRanges.push({ start: range.start + indexOffset, count: range.count });
			}
			vertexOffset += arrays.vertexData.length;
			indexOffset += arrays.indexData.length;
			outlineOffset += arrays.outlineVertexData.length;
			outlineIndexOffset += arrays.outlineIndexData.length;
		}
		return {
			vertexData: vertexData,
			indexData: indexData,
			outlineVertexData: outlineVertexData,
			outlineIndexData: outlineIndexData,
			outlineBaseData: outlineBaseData,
			outlineColorData: outlineColorData,
			outlineDepthData: outlineDepthData,
			outlineUvData: outlineUvData,
			skinData: new System.Float32Array(0),
			outlineSkinData: new System.Float32Array(0),
			skeleton: null,
			innerOutlineRanges: innerOutlineRanges,
			innerBodyRanges: innerBodyRanges,
			uvData: uvData,
			uv1Data: uv1Data,
			materialRanges: materialRanges,
		};
	}
}
