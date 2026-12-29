//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { ColorSpace } from "../core/graphic/colorspace.js";
import { ATTRIBUTE_LOCATIONS_3D, readOutlineVertexData } from "./renderer3d.js";
import { MeshBuilder } from "./toon/meshbuilder.js";


//==============================================================================
// 스킨 모형의 드로어블을 공통 그리기 길(Renderer3D, DrawQueue3D)의 모형으로 보이기.
// - 드로어블마다 Renderer3D.createMesh 의 결과와 같은 꼴의 모형 하나를 짓는다. 꼭짓점과 번호 버퍼는 자산이 올린 것을 그대로 쓰고 다시 올리지 않는다.
//   스킨 모형의 꼭짓점에 없는 칸(재질, 무늬, 인스턴스 행렬과 틴트, 파일에 없으면 색)은 값 하나짜리 버퍼를 인스턴스 어트리뷰트로 붙여 채운다.
// - 파일의 꼭짓점 색(glTF COLOR_0)은 바탕색에 곱하는 선형 값이다. 엔진의 꼭짓점 색 칸은 sRGB 라 엔진의 색 공간 곡선으로 바꿔 꼭짓점마다 4 바이트로 올린다. (encodeVertexColors)
//   툰, Lit, Unlit 이 모두 바탕색에 곱하고, 알파는 Lit 과 Unlit 만 읽는다. (재질 키워드 vertexColor)
// - 경계 구는 지금 자세의 것이다. 관절마다 그 관절을 따르는 꼭짓점의 바인드 자세 구를 한 번 셈해 두고(readJointBounds), 자세가 바뀔 때마다 관절 행렬로 옮긴 구들을 두른다(writePoseBounds).
//   스킨 꼭짓점은 관절마다 옮긴 자리의 가중 평균이라 옮긴 구들을 두른 구 안에 늘 든다.
// - 바깥선 껍데기는 메시 서술에 outlineShell 이 있는 드로어블만 짓는다. (MToon 을 따르며 읽은 바깥선 재질, createOutlineShellData)
//   껍데기의 점은 몸의 꼭짓점과 같은 차례라 관절, 가중치, UV 는 몸의 버퍼를 같이 읽고 자리와 번호 버퍼만 더 올린다.
// - 그리기 꼴은 모형 전체의 꼴 위에 드로어블마다의 꼴을 덮고 재질과 관절 행렬을 채운 것이다. (writeSkinnedDrawOptions)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 값 하나짜리 버퍼의 꼴. (어트리뷰트 이름, 수, 첫 자리, 값: 흰색, 빛남 없고 빛을 받음, 무늬 0, 단위 행렬, 흰 틴트)
const CONSTANT_ATTRIBUTE_LIST = System.Object.freeze([
	["vertexColor", 3, [1, 1, 1]],
	["vertexMaterial", 2, [0, 0]],
	["vertexDetail", 4, [0, 0, 0, 0]],
	["instanceMatrix0", 4, [1, 0, 0, 0]],
	["instanceMatrix1", 4, [0, 1, 0, 0]],
	["instanceMatrix2", 4, [0, 0, 1, 0]],
	["instanceMatrix3", 4, [0, 0, 0, 1]],
	["instanceTint", 4, [1, 1, 1, 1]],
]);
const CONSTANT_FLOAT_COUNT = CONSTANT_ATTRIBUTE_LIST.reduce((count, attribute) => count + attribute[1], 0);

/**
 * 값 하나짜리 버퍼의 바이트 수.
 * @private
 */
export const CONSTANT_ATTRIBUTE_BYTE_COUNT = CONSTANT_FLOAT_COUNT * 4;

// 관절 하나의 경계 칸 수. (관절 번호, 가운데 x, y, z, 반지름)
const JOINT_BOUNDS_FLOAT_COUNT = 5;

// 값 하나짜리 버퍼 → 담은 줄 수. (늘린 것만, 없으면 한 줄)
const constantRowCounts = new System.WeakMap();

// 자세 경계를 셈할 때 다시 쓰는 칸. (옮긴 구마다 x, y, z, 반지름, 가장 많은 것에 맞춰 는다)
let poseSphereValues = new System.Float64Array(4 * 96);


//==============================================================================
// 값 하나짜리 버퍼 짓기. (자산마다 하나, 드로어블이 모두 같이 쓴다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @returns { WebGLBuffer } 지은 버퍼.
 * @private
 */
export function createConstantAttributeBuffer(webGL2RenderingContext) {
	const values = new System.Float32Array(CONSTANT_FLOAT_COUNT);
	let offset = 0;
	for (const [, size, defaultValues] of CONSTANT_ATTRIBUTE_LIST) {
		values.set(defaultValues, offset);
		offset += size;
	}
	const buffer = webGL2RenderingContext.createBuffer();
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
	webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, values, webGL2RenderingContext.STATIC_DRAW);
	return buffer;
}

//==============================================================================
// 값 하나짜리 버퍼를 인스턴스 수만큼 늘리기. (같은 값을 줄마다 되풀이해 담는다, 버퍼 객체는 그대로라 지어 둔 버텍스 어레이도 그대로 쓴다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { WebGLBuffer } buffer - createConstantAttributeBuffer 의 결과.
 * @param { number } instanceCount - 한 번에 그릴 인스턴스 수.
 * @private
 */
export function reserveConstantAttributes(webGL2RenderingContext, buffer, instanceCount) {
	const rowCount = constantRowCounts.get(buffer) ?? 1;
	if (instanceCount <= rowCount) {
		return;
	}
	const nextRowCount = System.Math.max(instanceCount, rowCount * 2);
	const row = CONSTANT_ATTRIBUTE_LIST.flatMap((attribute) => attribute[2]);
	const values = new System.Float32Array(nextRowCount * CONSTANT_FLOAT_COUNT);
	for (let rowIndex = 0; rowIndex < nextRowCount; ++rowIndex) {
		values.set(row, rowIndex * CONSTANT_FLOAT_COUNT);
	}
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
	webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, values, webGL2RenderingContext.STATIC_DRAW);
	constantRowCounts.set(buffer, nextRowCount);
}

//==============================================================================
// 값 하나짜리 버퍼를 지금 묶인 버텍스 어레이에 붙이기. (인스턴스마다 하나씩 읽는 어트리뷰트라 보통 그리기의 모든 꼭짓점이 같은 값을 읽는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { WebGLBuffer } buffer - createConstantAttributeBuffer 의 결과.
 * @private
 */
export function attachConstantAttributes(webGL2RenderingContext, buffer) {
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
	let offset = 0;
	for (const [name, size] of CONSTANT_ATTRIBUTE_LIST) {
		const location = ATTRIBUTE_LOCATIONS_3D[name];
		webGL2RenderingContext.enableVertexAttribArray(location);
		webGL2RenderingContext.vertexAttribPointer(location, size, webGL2RenderingContext.FLOAT, false, CONSTANT_FLOAT_COUNT * 4, offset * 4);
		webGL2RenderingContext.vertexAttribDivisor(location, 1);
		offset += size;
	}
}

//==============================================================================
// 선형 꼭짓점 색을 엔진의 꼭짓점 색 칸 값으로 바꾸기. (rgb 는 sRGB, a 는 그대로, 0 ~ 255 로 반올림, 툰 GLB 읽기가 바탕색을 꼭짓점 색으로 담는 곡선과 같다)
//==============================================================================
/**
 * @param { ArrayLike<number> } vertexColors - 꼭짓점마다 선형 [r, g, b, a]. (0 ~ 1)
 * @param { string } colorSpace - 색 공간. (ColorSpace, 감마면 pow 1 / 2.2, 선형이면 sRGB 표준 곡선, 셰이더가 푸는 곡선의 역)
 * @returns { Uint8Array } 꼭짓점마다 4 바이트.
 * @private
 */
export function encodeVertexColors(vertexColors, colorSpace) {
	const bytes = new System.Uint8Array(vertexColors.length);
	for (let index = 0; index < vertexColors.length; ++index) {
		let value = System.Math.max(0, System.Math.min(1, vertexColors[index]));
		if (index % 4 !== 3) {
			if (colorSpace === ColorSpace.linear) {
				value = value <= 0.0031308 ? value * 12.92 : 1.055 * System.Math.pow(value, 1 / 2.4) - 0.055;
			}
			else {
				value = System.Math.pow(value, 1 / 2.2);
			}
		}
		bytes[index] = System.Math.floor(value * 255 + 0.5);
	}
	return bytes;
}

//==============================================================================
// 꼭짓점 색 버퍼를 지금 묶인 버텍스 어레이에 붙이기. (값 하나짜리 버퍼의 흰색 대신, 꼭짓점마다 하나씩 읽는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { WebGLBuffer } buffer - encodeVertexColors 의 바이트를 올린 버퍼.
 * @private
 */
export function attachVertexColors(webGL2RenderingContext, buffer) {
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
	webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexColor);
	webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexColor, 4, webGL2RenderingContext.UNSIGNED_BYTE, true, 0, 0);
	webGL2RenderingContext.vertexAttribDivisor(ATTRIBUTE_LOCATIONS_3D.vertexColor, 0);
}

//==============================================================================
// 관절마다의 바인드 자세 경계 구 셈하기. (그 관절의 가중치가 0 보다 큰 꼭짓점을 두른 구, 가운데는 상자의 가운데, 올릴 때 한 번)
// - 가중치의 합이 1 이 아닌 꼭짓점은 그만큼 원점 쪽이나 바깥으로 벗어난다. 가장 크게 벗어난 몫을 weightError 로 돌려주어 자세 경계가 그만큼 넓힌다.
//==============================================================================
/**
 * @param { { positions: ArrayLike<number>, joints: ArrayLike<number>, weights: ArrayLike<number> } } meshDescription - 중립 메시 서술. (꼭짓점마다 자리 3, 관절 4, 가중치 4)
 * @returns { { values: Float64Array, weightError: number } } 관절마다 [관절 번호, x, y, z, 반지름] 을 이은 것(번호 차례)과 가중치 합이 1 에서 벗어난 가장 큰 값.
 * @private
 */
export function readJointBounds(meshDescription) {
	const positions = meshDescription.positions;
	const joints = meshDescription.joints;
	const weights = meshDescription.weights;
	const vertexCount = System.Math.floor(positions.length / 3);
	const boxTable = new System.Map(); // 관절 번호 → { minimum, maximum, radius }
	let weightError = 0;
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		let weightSum = 0;
		for (let slotIndex = 0; slotIndex < 4; ++slotIndex) {
			const weight = weights[vertexIndex * 4 + slotIndex];
			weightSum += weight;
			if (!(weight > 0)) {
				continue;
			}
			const jointIndex = joints[vertexIndex * 4 + slotIndex];
			let box = boxTable.get(jointIndex);
			if (box === undefined) {
				box = { minimum: [System.Infinity, System.Infinity, System.Infinity], maximum: [-System.Infinity, -System.Infinity, -System.Infinity], radius: 0 };
				boxTable.set(jointIndex, box);
			}
			for (let axis = 0; axis < 3; ++axis) {
				const value = positions[vertexIndex * 3 + axis];
				box.minimum[axis] = System.Math.min(box.minimum[axis], value);
				box.maximum[axis] = System.Math.max(box.maximum[axis], value);
			}
		}
		weightError = System.Math.max(weightError, System.Math.abs(1 - weightSum));
	}
	const jointIndexList = System.Array.from(boxTable.keys()).sort((left, right) => left - right);
	const values = new System.Float64Array(jointIndexList.length * JOINT_BOUNDS_FLOAT_COUNT);
	for (let index = 0; index < jointIndexList.length; ++index) {
		const box = boxTable.get(jointIndexList[index]);
		box.offset = index * JOINT_BOUNDS_FLOAT_COUNT;
		values[box.offset] = jointIndexList[index];
		for (let axis = 0; axis < 3; ++axis) {
			values[box.offset + 1 + axis] = (box.minimum[axis] + box.maximum[axis]) * 0.5;
		}
	}
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		for (let slotIndex = 0; slotIndex < 4; ++slotIndex) {
			if (!(weights[vertexIndex * 4 + slotIndex] > 0)) {
				continue;
			}
			const offset = boxTable.get(joints[vertexIndex * 4 + slotIndex]).offset;
			const deltaX = positions[vertexIndex * 3] - values[offset + 1];
			const deltaY = positions[vertexIndex * 3 + 1] - values[offset + 2];
			const deltaZ = positions[vertexIndex * 3 + 2] - values[offset + 3];
			values[offset + 4] = System.Math.max(values[offset + 4], System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ));
		}
	}
	return { values: values, weightError: weightError };
}

//==============================================================================
// 모프 타깃이 꼭짓점 하나를 옮길 수 있는 가장 긴 길이. (꼭짓점마다 타깃들의 위치 델타 길이를 더한 것 가운데 가장 큰 것, 가중치 1 까지)
//==============================================================================
/**
 * @param { Array<object> } morphTargetList - [{ positionDeltas }]
 * @param { number } vertexCount - 꼭짓점 수.
 * @returns { number } 길이. (모형 좌표, 타깃이 없으면 0)
 * @private
 */
export function readMorphReach(morphTargetList, vertexCount) {
	if (morphTargetList.length === 0) {
		return 0;
	}
	const reachValues = new System.Float64Array(vertexCount);
	for (const morphTarget of morphTargetList) {
		const positionDeltas = morphTarget.positionDeltas;
		const count = System.Math.min(vertexCount, System.Math.floor(positionDeltas.length / 3));
		for (let vertexIndex = 0; vertexIndex < count; ++vertexIndex) {
			const deltaX = positionDeltas[vertexIndex * 3];
			const deltaY = positionDeltas[vertexIndex * 3 + 1];
			const deltaZ = positionDeltas[vertexIndex * 3 + 2];
			reachValues[vertexIndex] += System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
		}
	}
	let reach = 0;
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		reach = System.Math.max(reach, reachValues[vertexIndex]);
	}
	return reach;
}

//==============================================================================
// 메시 서술의 꼭짓점 색. (꼭짓점마다 다 있을 때만, 없거나 모자라면 null)
//==============================================================================
/**
 * @param { object } meshDescription - 중립 메시 서술.
 * @returns { ArrayLike<number> | null } 꼭짓점마다 선형 [r, g, b, a].
 * @private
 */
export function readVertexColors(meshDescription) {
	const vertexColors = meshDescription.vertexColors;
	return vertexColors !== undefined && vertexColors !== null && vertexColors.length > 0 && vertexColors.length === meshDescription.positions.length / 3 * 4 ? vertexColors : null;
}

//==============================================================================
// 메시 서술의 몸으로 바깥선 껍데기의 자료 짓기. (readGlbArrays 가 짓는 껍데기와 같은 셈 MeshBuilder.addTriangleShell, 점은 몸의 꼭짓점과 같은 차례)
// - 굵기는 outlineShell.matrix 를 곱한 뒤의 길이다. (스킨 없는 메시는 노드의 쉬는 월드 행렬, 스킨 메시는 단위 행렬) 미는 쪽은 메시 좌표로 되돌려 담는다.
//==============================================================================
/**
 * @param { object } meshDescription - 중립 메시 서술. ({ positions, indices, outlineShell: { width, matrix } })
 * @param { ArrayLike<number> } normals - 올릴 노멀. (꼭짓점마다 셋)
 * @returns { { vertexData: Float32Array, indexData: Uint32Array } | null } 꼭짓점마다 [바탕 자리 3, 미는 쪽 3] 과 껍데기 번호. (남은 세모가 없으면 null)
 * @private
 */
export function createOutlineShellData(meshDescription, normals) {
	const positions = meshDescription.positions;
	const matrix = meshDescription.outlineShell.matrix;
	const indices = meshDescription.indices !== null ? meshDescription.indices : System.Array.from({ length: positions.length / 3 }, (value, index) => {
		return index;
	});
	const builder = new MeshBuilder();
	builder.addTriangleShell(positions, normals, indices, matrix, meshDescription.outlineShell.width, null, null);
	const arrays = builder.readArrays();
	if (arrays.outlineIndexData.length === 0) {
		return null;
	}
	const vertexData = readOutlineVertexData(arrays.outlineVertexData, arrays.outlineBaseData);
	const inverseElements = Matrix4.createInverse(matrix).getElements();
	for (let vertexIndex = 0; vertexIndex < positions.length / 3; ++vertexIndex) {
		const offset = vertexIndex * 6;
		const pushX = vertexData[offset + 3];
		const pushY = vertexData[offset + 4];
		const pushZ = vertexData[offset + 5];
		for (let axis = 0; axis < 3; ++axis) {
			vertexData[offset + axis] = positions[vertexIndex * 3 + axis];
			vertexData[offset + 3 + axis] = inverseElements[axis] * pushX + inverseElements[4 + axis] * pushY + inverseElements[8 + axis] * pushZ;
		}
	}
	return { vertexData: vertexData, indexData: arrays.outlineIndexData };
}

//==============================================================================
// 드로어블의 공통 길 모형 짓기. (인스턴스마다, Renderer3D.createMesh 의 결과와 같은 칸, 버퍼와 버텍스 어레이는 자산의 것이라 지우지 않는다)
//==============================================================================
/**
 * @param { object } drawable - 드로어블. (vertexArray, indexBuffer, meshDescription, morphWeights)
 * @param { WebGLBuffer } constantAttributeBuffer - 자산의 값 하나짜리 버퍼.
 * @param { number } uvComponentCount - 꼭짓점마다의 UV 수. (0, 2, 4)
 * @param { object } probeBounds - 모형 전체의 경계. ({ boundingCenter, boundingRadius }, 드로어블이 모두 같은 객체를 쥔다)
 * @returns { object } 모형. (syncDrawableMesh 로 모프 칸을, writePoseBounds 로 경계 구를 채운다)
 * @private
 */
export function createDrawableMesh(drawable, constantAttributeBuffer, uvComponentCount, probeBounds) {
	return {
		bodyVertexArray: drawable.vertexArray,
		bodyIndexCount: drawable.isIndexed ? drawable.indexCount : drawable.vertexCount,
		outlineVertexArray: drawable.outlineVertexArray,
		outlineIndexCount: drawable.outlineIndexCount,
		instanceBuffer: constantAttributeBuffer,
		buffers: [],
		isSkinned: true,
		hasUv: uvComponentCount > 0,
		hasSecondUv: uvComponentCount === 4,
		hasVertexColor: readVertexColors(drawable.meshDescription) !== null, // 파일의 꼭짓점 색을 가졌는지. (Lit 과 Unlit 이 재질 키워드 vertexColor 로 받는다)
		isPoseMirrored: false, // 지금 자세의 관절 행렬이 거울인지. (writePoseBounds)
		boundingCenter: [0, 0, 0],
		boundingRadius: 0,
		vertexBuffer: null, // 섞어 담은 몸 꼭짓점 버퍼가 없다. (attachBody 가 드로어블의 버퍼를 붙인다)
		attachBody: null, // 드로어블의 꼭짓점과 번호 버퍼를 지금 묶인 버텍스 어레이에 붙이는 함수. (자동 인스턴싱의 묶음 자리, 스킨 모형이 채운다)
		attachOutline: null, // 바깥선 껍데기를 붙이는 함수. (attachBody 와 같다)
		reserveInstances: (webGL2RenderingContext, instanceCount) => reserveConstantAttributes(webGL2RenderingContext, constantAttributeBuffer, instanceCount), // 묶음의 인스턴스마다 값 하나짜리 칸을 둔다.
		vertexDataCopy: null,
		skinBuffer: null,
		uvBuffer: null,
		bodyIndexBuffer: drawable.indexBuffer,
		outlineBuffer: null,
		outlineSkinBuffer: null,
		outlineColorBuffer: null,
		outlineColorSource: null,
		outlineColorVertexArrays: [],
		outlineDepthBuffer: null,
		outlineUvBuffer: null,
		outlineIndexBuffer: null,
		morph: null,
		outlineMorph: null,
		morphTargetNames: [],
		morphWeights: drawable.morphWeights,
		bodyIndexComponentType: drawable.isIndexed ? drawable.indexComponentType : 0,
		probeBounds: probeBounds,
	};
}

//==============================================================================
// 공통 길 모형의 모프 칸을 드로어블에 맞추기. (모프 텍스처를 올렸거나 타깃을 더한 뒤, 가중치는 드로어블의 배열을 그대로 쥐어 바꾸면 바로 걸린다)
//==============================================================================
/**
 * @param { object } drawable - 드로어블. (mesh 를 쥔 것)
 * @private
 */
export function syncDrawableMesh(drawable) {
	const mesh = drawable.mesh;
	mesh.morphWeights = drawable.morphWeights;
	if (drawable.morphTexture === null) {
		mesh.morph = null;
		mesh.outlineMorph = null;
		return;
	}
	const targetCount = drawable.morphTargetList.length;
	if (mesh.morph !== null && mesh.morph.texture === drawable.morphTexture && mesh.morph.targetCount === targetCount) {
		return;
	}
	mesh.morph = { texture: drawable.morphTexture, textureWidth: drawable.morphTextureWidth, rowsPerTarget: drawable.morphRowsPerTarget, firstVertex: 0, vertexCount: drawable.vertexCount, targetCount: targetCount };
	if (mesh.outlineVertexArray !== null) {
		// 껍데기의 점은 몸의 꼭짓점과 같은 차례다. (노멀 델타가 있으면 그것을 뺀 텍스처로, 껍데기의 노멀 칸은 미는 쪽이다)
		mesh.outlineMorph = drawable.outlineMorphTexture !== null ? System.Object.assign({}, mesh.morph, { texture: drawable.outlineMorphTexture }) : mesh.morph;
	}
	mesh.morphTargetNames = drawable.morphTargetList.map((morphTarget) => morphTarget.name);
}

//==============================================================================
// 지금 자세의 경계 구를 공통 길 모형에 쓰기. (관절마다의 바인드 자세 구를 관절 행렬로 옮겨 두른다, 모프가 옮길 수 있는 길이만큼 넓힌다)
// - 첫 관절의 행렬이 거울(행렬식이 음수)인지도 적는다. 음수 크기의 노드로 뒤집은 부품은 감기를 뒤집어 그려야 앞면이 보이고 노멀이 바깥을 본다. (isMirroredMesh)
//==============================================================================
/**
 * @param { object } mesh - createDrawableMesh 의 결과.
 * @param { { values: Float64Array, weightError: number } } jointBounds - readJointBounds 의 결과.
 * @param { ArrayLike<number> } jointMatrixArray - 관절 행렬의 수. (관절마다 16)
 * @param { number } morphReach - readMorphReach 의 결과. (가중치가 1 보다 크면 그만큼 곱한다)
 * @private
 */
export function writePoseBounds(mesh, jointBounds, jointMatrixArray, morphReach) {
	const boundsValues = jointBounds.values;
	const boundsCount = boundsValues.length / JOINT_BOUNDS_FLOAT_COUNT;
	if (poseSphereValues.length < boundsCount * 4) {
		poseSphereValues = new System.Float64Array(boundsCount * 4);
	}
	const spheres = poseSphereValues;
	let reach = morphReach;
	if (morphReach > 0) {
		let weightScale = 1;
		const morphWeights = mesh.morphWeights;
		for (let targetIndex = 0; targetIndex < morphWeights.length; ++targetIndex) {
			weightScale = System.Math.max(weightScale, System.Math.abs(morphWeights[targetIndex]));
		}
		reach *= weightScale;
	}
	let sphereCount = 0;
	let minimumX = System.Infinity;
	let minimumY = System.Infinity;
	let minimumZ = System.Infinity;
	let maximumX = -System.Infinity;
	let maximumY = -System.Infinity;
	let maximumZ = -System.Infinity;
	for (let index = 0; index < boundsCount; ++index) {
		const offset = index * JOINT_BOUNDS_FLOAT_COUNT;
		const matrixOffset = boundsValues[offset] * 16;
		if (matrixOffset + 16 > jointMatrixArray.length) {
			continue;
		}
		const centerX = boundsValues[offset + 1];
		const centerY = boundsValues[offset + 2];
		const centerZ = boundsValues[offset + 3];
		const m0 = jointMatrixArray[matrixOffset];
		const m1 = jointMatrixArray[matrixOffset + 1];
		const m2 = jointMatrixArray[matrixOffset + 2];
		const m4 = jointMatrixArray[matrixOffset + 4];
		const m5 = jointMatrixArray[matrixOffset + 5];
		const m6 = jointMatrixArray[matrixOffset + 6];
		const m8 = jointMatrixArray[matrixOffset + 8];
		const m9 = jointMatrixArray[matrixOffset + 9];
		const m10 = jointMatrixArray[matrixOffset + 10];
		const x = m0 * centerX + m4 * centerY + m8 * centerZ + jointMatrixArray[matrixOffset + 12];
		const y = m1 * centerX + m5 * centerY + m9 * centerZ + jointMatrixArray[matrixOffset + 13];
		const z = m2 * centerX + m6 * centerY + m10 * centerZ + jointMatrixArray[matrixOffset + 14];
		if (sphereCount === 0) {
			mesh.isPoseMirrored = m0 * (m5 * m10 - m6 * m9) - m4 * (m1 * m10 - m2 * m9) + m8 * (m1 * m6 - m2 * m5) < 0;
		}
		// 행렬이 길이를 늘리는 가장 큰 배. (열끼리의 안쪽 곱으로 잡은 위쪽 한계, 돌림과 배율이면 가장 긴 열의 길이와 같고 기울면 그보다 크다)
		const dotXY = System.Math.abs(m0 * m4 + m1 * m5 + m2 * m6);
		const dotXZ = System.Math.abs(m0 * m8 + m1 * m9 + m2 * m10);
		const dotYZ = System.Math.abs(m4 * m8 + m5 * m9 + m6 * m10);
		const scale = System.Math.sqrt(System.Math.max(m0 * m0 + m1 * m1 + m2 * m2 + dotXY + dotXZ, m4 * m4 + m5 * m5 + m6 * m6 + dotXY + dotYZ, m8 * m8 + m9 * m9 + m10 * m10 + dotXZ + dotYZ));
		const radius = (boundsValues[offset + 4] + reach) * scale;
		spheres[sphereCount * 4] = x;
		spheres[sphereCount * 4 + 1] = y;
		spheres[sphereCount * 4 + 2] = z;
		spheres[sphereCount * 4 + 3] = radius;
		sphereCount += 1;
		minimumX = System.Math.min(minimumX, x - radius);
		minimumY = System.Math.min(minimumY, y - radius);
		minimumZ = System.Math.min(minimumZ, z - radius);
		maximumX = System.Math.max(maximumX, x + radius);
		maximumY = System.Math.max(maximumY, y + radius);
		maximumZ = System.Math.max(maximumZ, z + radius);
	}
	const center = mesh.boundingCenter;
	if (sphereCount === 0) {
		center[0] = 0;
		center[1] = 0;
		center[2] = 0;
		mesh.boundingRadius = 0;
		return;
	}
	center[0] = (minimumX + maximumX) * 0.5;
	center[1] = (minimumY + maximumY) * 0.5;
	center[2] = (minimumZ + maximumZ) * 0.5;
	let boundingRadius = 0;
	for (let index = 0; index < sphereCount; ++index) {
		const deltaX = spheres[index * 4] - center[0];
		const deltaY = spheres[index * 4 + 1] - center[1];
		const deltaZ = spheres[index * 4 + 2] - center[2];
		boundingRadius = System.Math.max(boundingRadius, System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ) + spheres[index * 4 + 3]);
	}
	if (jointBounds.weightError > 0) {
		boundingRadius += jointBounds.weightError * (System.Math.sqrt(center[0] * center[0] + center[1] * center[1] + center[2] * center[2]) + boundingRadius);
	}
	mesh.boundingRadius = boundingRadius;
}

//==============================================================================
// 모형 전체의 경계 구 쓰기. (드로어블마다의 경계 구를 두른다, 라이트 프로브와 반사 프로브를 드로어블이 모두 이 자리에서 고른다)
//==============================================================================
/**
 * @param { object } probeBounds - 쓸 곳. ({ boundingCenter, boundingRadius })
 * @param { Array<object> } drawableList - 드로어블 목록. (mesh 를 쥔 것)
 * @private
 */
export function writeModelBounds(probeBounds, drawableList) {
	const center = probeBounds.boundingCenter;
	for (let axis = 0; axis < 3; ++axis) {
		let minimum = System.Infinity;
		let maximum = -System.Infinity;
		for (const drawable of drawableList) {
			const mesh = drawable.mesh;
			minimum = System.Math.min(minimum, mesh.boundingCenter[axis] - mesh.boundingRadius);
			maximum = System.Math.max(maximum, mesh.boundingCenter[axis] + mesh.boundingRadius);
		}
		center[axis] = minimum <= maximum ? (minimum + maximum) * 0.5 : 0;
	}
	let boundingRadius = 0;
	for (const drawable of drawableList) {
		const mesh = drawable.mesh;
		const deltaX = mesh.boundingCenter[0] - center[0];
		const deltaY = mesh.boundingCenter[1] - center[1];
		const deltaZ = mesh.boundingCenter[2] - center[2];
		boundingRadius = System.Math.max(boundingRadius, System.Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ) + mesh.boundingRadius);
	}
	probeBounds.boundingRadius = boundingRadius;
}

//==============================================================================
// 드로어블 하나에 걸 드로어블마다의 꼴 찾기. (번호나 이름이 맞는 것 가운데 목록의 뒤 것, 없으면 null)
// - 이름은 드로어블의 재질 이름(materialName)이나 메시를 가진 노드의 이름이다. 같은 이름이 여럿이면 모두에 걸린다.
//==============================================================================
/**
 * @param { Array<{ drawable: (number | string), options: object }> } drawableOptionsList - 드로어블마다의 꼴 목록.
 * @param { Array<object> } nodeList - 모형의 노드 목록.
 * @param { object } drawable - 드로어블.
 * @param { number } drawableIndex - 드로어블 번호.
 * @returns { object | null } 그리기 꼴.
 * @private
 */
export function findDrawableOptions(drawableOptionsList, nodeList, drawable, drawableIndex) {
	for (let index = drawableOptionsList.length - 1; index >= 0; --index) {
		const key = drawableOptionsList[index].drawable;
		if (key === drawableIndex || (typeof key === "string" && key !== "" && (key === drawable.materialName || (drawable.nodeIndex >= 0 && key === nodeList[drawable.nodeIndex].name)))) {
			return drawableOptionsList[index].options;
		}
	}
	return null;
}

//==============================================================================
// 드로어블 하나를 그릴 꼴 쓰기. (모형 전체의 꼴 위에 드로어블마다의 꼴을 덮고, 재질이 없으면 드로어블의 재질, 관절 행렬과 모프 가중치는 지금 자세의 것)
// - 쓸 객체를 프레임마다 다시 쓴다. 앞서 있던 칸은 지우지 않고 undefined 로 둔다. (주지 않은 것과 같다, 칸을 지우면 V8 이 객체를 느린 꼴로 바꾼다)
//==============================================================================
/**
 * @param { object } target - 쓸 꼴 객체.
 * @param { object } modelOptions - 모형 전체의 꼴.
 * @param { object | null } drawableOptions - 그 드로어블의 꼴. (findDrawableOptions 의 결과, 준 칸만 덮는다)
 * @param { object } drawable - 드로어블.
 * @param { Float32Array } jointMatrices - 지금 자세의 관절 행렬.
 * @returns { object } target.
 * @private
 */
export function writeSkinnedDrawOptions(target, modelOptions, drawableOptions, drawable, jointMatrices) {
	for (const name in target) {
		target[name] = undefined;
	}
	for (const name in modelOptions) {
		target[name] = modelOptions[name];
	}
	if (drawableOptions !== null) {
		for (const name in drawableOptions) {
			if (drawableOptions[name] !== undefined) {
				target[name] = drawableOptions[name];
			}
		}
	}
	if (target.material === undefined || target.material === null) {
		target.material = drawable.material;
	}
	target.jointMatrices = jointMatrices;
	target.morphWeights = undefined; // 모형의 가중치. (경계 구도 그 가중치로 셈한다)
	return target;
}
