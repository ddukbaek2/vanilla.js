//==============================================================================
// GLB 꼭짓점 색으로 바깥선 굵기 시험. (node tests/graphics3d/glbvertexcoloroutline.test.mjs)
// - outlineOptions.outlineWidthFromVertexColor 가 참이면 새로 짓는 껍데기의 점마다 미는 길이가 COLOR_0 의 알파만큼 곱해진다. (lilToon 의 RGBA -> Normal & Width 의 A)
// - 옵션을 주지 않거나, COLOR_0 이 없거나 RGB 뿐이면 지은 배열이 바이트까지 그대로다. 몸의 꼭짓점은 옵션과 상관없이 그대로다.
// - 정규화 정수 색(UNSIGNED_BYTE)은 glTF 명세대로 c / 255 로 읽는다. 노멀이 없어 평평한 노멀로 푼 프리미티브도 알파를 삼각형 꼭짓점마다 따라 푼다.
// - readGlbNodeArrays 도 같은 옵션을 받는다.
//==============================================================================
import { readGlbArrays, readGlbNodeArrays } from "../../src/graphics3d/toon/glbmeshreader.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

// 사면체. (점마다 가운데에서 바깥쪽 노멀, 바깥을 보는 감기)
const POSITIONS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const NORMALS = POSITIONS.map((position) => {
	const direction = position.map((value) => value - 0.25);
	const length = Math.hypot(direction[0], direction[1], direction[2]);
	return direction.map((value) => value / length);
});
const INDICES = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
const ALPHAS = [1, 0.5, 0, 0.25];
const OUTLINE_OPTIONS = { width: 0.1, addedParts: ["hull"] };
const COLOR_OPTIONS = { width: 0.1, addedParts: ["hull"], outlineWidthFromVertexColor: true };

//==============================================================================
// GLB 짓기. (attributeList 의 { name, values, componentType, type, normalized } 마다 접근자 하나, 끝에 색인)
//==============================================================================
function createGlb(attributeList) {
	const arrayTable = { 5126: Float32Array, 5121: Uint8Array, 5123: Uint16Array };
	const sizeTable = { SCALAR: 1, VEC3: 3, VEC4: 4 };
	const pieceList = [];
	const accessors = [];
	const bufferViews = [];
	const attributes = {};
	let byteLength = 0;
	const addPiece = (bytes, accessor) => {
		bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length });
		accessor.bufferView = bufferViews.length - 1;
		accessors.push(accessor);
		pieceList.push({ offset: byteLength, bytes: bytes });
		byteLength += Math.ceil(bytes.length / 4) * 4;
		return accessors.length - 1;
	};
	for (const attribute of attributeList) {
		const typedArray = new arrayTable[attribute.componentType](attribute.values);
		const accessor = { componentType: attribute.componentType, count: attribute.values.length / sizeTable[attribute.type], type: attribute.type };
		if (attribute.normalized === true) {
			accessor.normalized = true;
		}
		attributes[attribute.name] = addPiece(new Uint8Array(typedArray.buffer), accessor);
	}
	const indexAccessor = addPiece(new Uint8Array(new Uint16Array(INDICES).buffer), { componentType: 5123, count: INDICES.length, type: "SCALAR" });
	const binaryBytes = new Uint8Array(byteLength);
	for (const piece of pieceList) {
		binaryBytes.set(piece.bytes, piece.offset);
	}
	const json = {
		asset: { version: "2.0" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [{ name: "hull", mesh: 0 }],
		meshes: [{ primitives: [{ attributes: attributes, indices: indexAccessor }] }],
		accessors: accessors,
		bufferViews: bufferViews,
		buffers: [{ byteLength: binaryBytes.length }],
	};
	let jsonText = JSON.stringify(json);
	while (jsonText.length % 4 !== 0) {
		jsonText += " ";
	}
	const jsonBytes = new TextEncoder().encode(jsonText);
	const totalLength = 12 + 8 + jsonBytes.length + 8 + binaryBytes.length;
	const arrayBuffer = new ArrayBuffer(totalLength);
	const dataView = new DataView(arrayBuffer);
	dataView.setUint32(0, 0x46546c67, true);
	dataView.setUint32(4, 2, true);
	dataView.setUint32(8, totalLength, true);
	dataView.setUint32(12, jsonBytes.length, true);
	dataView.setUint32(16, 0x4e4f534a, true);
	new Uint8Array(arrayBuffer, 20, jsonBytes.length).set(jsonBytes);
	dataView.setUint32(20 + jsonBytes.length, binaryBytes.length, true);
	dataView.setUint32(24 + jsonBytes.length, 0x004e4942, true);
	new Uint8Array(arrayBuffer, 28 + jsonBytes.length, binaryBytes.length).set(binaryBytes);
	return arrayBuffer;
}

//==============================================================================
// 껍데기 점마다 미는 길이. (outlineVertexData - outlineBaseData 의 길이)
//==============================================================================
function readPushLengths(arrays) {
	const lengths = [];
	for (let index = 0; index < arrays.outlineVertexData.length; index += 3) {
		lengths.push(Math.hypot(arrays.outlineVertexData[index] - arrays.outlineBaseData[index], arrays.outlineVertexData[index + 1] - arrays.outlineBaseData[index + 1], arrays.outlineVertexData[index + 2] - arrays.outlineBaseData[index + 2]));
	}
	return lengths;
}

//==============================================================================
// 두 배열이 바이트까지 같은지.
//==============================================================================
function isSameArray(first, second) {
	if (first.length !== second.length) {
		return false;
	}
	for (let index = 0; index < first.length; ++index) {
		if (!Object.is(first[index], second[index])) {
			return false;
		}
	}
	return true;
}

const positionAttribute = { name: "POSITION", values: POSITIONS.flat(), componentType: 5126, type: "VEC3" };
const normalAttribute = { name: "NORMAL", values: NORMALS.flat(), componentType: 5126, type: "VEC3" };
const floatColorAttribute = { name: "COLOR_0", values: ALPHAS.flatMap((alpha) => [0.5, 0.5, 0.5, alpha]), componentType: 5126, type: "VEC4" };
const plainGlb = createGlb([positionAttribute, normalAttribute]);
const colorGlb = createGlb([positionAttribute, normalAttribute, floatColorAttribute]);

// 옵션이 없으면 그대로.
const plainArrays = readGlbArrays(plainGlb, OUTLINE_OPTIONS);
const colorWithoutOption = readGlbArrays(colorGlb, OUTLINE_OPTIONS);
check(plainArrays.outlineVertexData.length === POSITIONS.length * 3, "새로 지은 껍데기의 점 수 (" + plainArrays.outlineVertexData.length / 3 + ")");
check(isSameArray(plainArrays.outlineVertexData, colorWithoutOption.outlineVertexData), "옵션을 주지 않으면 COLOR_0 이 있어도 껍데기가 그대로");
check(isSameArray(plainArrays.outlineIndexData, colorWithoutOption.outlineIndexData), "옵션을 주지 않으면 껍데기 색인이 그대로");
const plainWithOption = readGlbArrays(plainGlb, COLOR_OPTIONS);
check(isSameArray(plainArrays.outlineVertexData, plainWithOption.outlineVertexData), "COLOR_0 이 없으면 옵션을 주어도 껍데기가 그대로");

// 옵션을 주면 미는 길이가 알파만큼 곱해진다.
const colorArrays = readGlbArrays(colorGlb, COLOR_OPTIONS);
check(isSameArray(colorWithoutOption.vertexData, colorArrays.vertexData), "몸의 꼭짓점은 옵션과 상관없이 그대로");
check(isSameArray(colorWithoutOption.outlineBaseData, colorArrays.outlineBaseData), "껍데기의 바탕 자리는 그대로");
const plainLengths = readPushLengths(colorWithoutOption);
const colorLengths = readPushLengths(colorArrays);
for (let vertexIndex = 0; vertexIndex < ALPHAS.length; ++vertexIndex) {
	check(plainLengths[vertexIndex] > 0.05, "옵션 없는 껍데기는 점마다 밀림 " + vertexIndex);
	checkNear(colorLengths[vertexIndex], plainLengths[vertexIndex] * ALPHAS[vertexIndex], 1e-6, "점 " + vertexIndex + " 의 미는 길이가 알파 " + ALPHAS[vertexIndex] + " 배");
}

// RGB 뿐인 COLOR_0 은 그대로.
const rgbGlb = createGlb([positionAttribute, normalAttribute, { name: "COLOR_0", values: ALPHAS.flatMap(() => [0.2, 0.4, 0.6]), componentType: 5126, type: "VEC3" }]);
check(isSameArray(plainArrays.outlineVertexData, readGlbArrays(rgbGlb, COLOR_OPTIONS).outlineVertexData), "RGB 뿐인 COLOR_0 은 껍데기가 그대로");

// 정규화 정수 색은 c / 255.
const byteGlb = createGlb([positionAttribute, normalAttribute, { name: "COLOR_0", values: [255, 255, 255, 255, 255, 255, 255, 128, 255, 255, 255, 0, 255, 255, 255, 51], componentType: 5121, type: "VEC4", normalized: true }]);
const byteLengths = readPushLengths(readGlbArrays(byteGlb, COLOR_OPTIONS));
const byteAlphas = [1, 128 / 255, 0, 51 / 255];
for (let vertexIndex = 0; vertexIndex < byteAlphas.length; ++vertexIndex) {
	checkNear(byteLengths[vertexIndex], plainLengths[vertexIndex] * byteAlphas[vertexIndex], 1e-6, "정수 색 점 " + vertexIndex + " 의 미는 길이");
}

// 노멀이 없어 평평한 노멀로 푼 프리미티브도 알파가 삼각형 꼭짓점마다 따라간다.
const flatGlb = createGlb([positionAttribute, floatColorAttribute]);
const flatPlainLengths = readPushLengths(readGlbArrays(flatGlb, OUTLINE_OPTIONS));
const flatColorLengths = readPushLengths(readGlbArrays(flatGlb, COLOR_OPTIONS));
checkEqual(flatColorLengths.length, INDICES.length, "평평한 노멀 껍데기는 삼각형 꼭짓점마다 점 하나");
for (let cornerIndex = 0; cornerIndex < INDICES.length; ++cornerIndex) {
	checkNear(flatColorLengths[cornerIndex], flatPlainLengths[cornerIndex] * ALPHAS[INDICES[cornerIndex]], 1e-6, "평평한 노멀 꼭짓점 " + cornerIndex + " 의 미는 길이");
}

// readGlbNodeArrays 도 같다.
const nodeLengths = readPushLengths(readGlbNodeArrays(colorGlb, COLOR_OPTIONS).hull);
const nodePlainArrays = readGlbNodeArrays(colorGlb, OUTLINE_OPTIONS).hull;
check(isSameArray(nodePlainArrays.outlineVertexData, readGlbNodeArrays(plainGlb, OUTLINE_OPTIONS).hull.outlineVertexData), "readGlbNodeArrays 도 옵션을 주지 않으면 그대로");
for (let vertexIndex = 0; vertexIndex < ALPHAS.length; ++vertexIndex) {
	checkNear(nodeLengths[vertexIndex], plainLengths[vertexIndex] * ALPHAS[vertexIndex], 1e-6, "readGlbNodeArrays 점 " + vertexIndex + " 의 미는 길이");
}

finish("glbvertexcoloroutline");
