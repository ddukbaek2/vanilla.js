//==============================================================================
// GLB 꼭짓점 색을 무늬 칸으로 읽기 시험. (node tests/graphics3d/glbvertexcolordetail.test.mjs)
// - readOptions 를 주지 않거나 null, vertexColorUsage color 면 지은 배열이 바이트까지 그대로다. (무늬 칸은 0)
// - vertexColorUsage detail 이면 COLOR_0 의 RGBA 가 꼭짓점 무늬 칸(꼭짓점의 수 11 ~ 14)에 든다. 나머지 수(자리, 노멀, 색, 재질)는 그대로다.
// - RGB 뿐인 COLOR_0 은 A 가 1, COLOR_0 이 없으면 glTF 의 기본값대로 모두 1, 정규화 정수 색은 c / 255 다.
// - 노멀이 없어 평평한 노멀로 푼 프리미티브도 색이 삼각형 꼭짓점마다 따라 풀린다. readGlbNodeArrays 도 같은 꼴을 받는다.
// - vertexColorUsage baseColor 면 COLOR_0 의 RGB 를 baseColorFactor 에 곱해 꼭짓점 몸 색(꼭짓점의 수 6 ~ 8)으로 담는다. 무늬 칸은 0, 나머지 수는 그대로, COLOR_0 이 없으면 color 와 같다.
// - 러스트 판 tests/glbvertexcolordetail.rs 가 같은 것을 본다.
//==============================================================================
import { readGlbArrays, readGlbNodeArrays, ToonVertexColorUsage } from "../../src/graphics3d/toon/glbmeshreader.js";
import { VERTEX_FLOAT_COUNT } from "../../src/graphics3d/toon/meshbuilder.js";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";

// 사면체. (점마다 가운데에서 바깥쪽 노멀, 바깥을 보는 감기)
const POSITIONS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const NORMALS = POSITIONS.map((position) => {
	const direction = position.map((value) => value - 0.25);
	const length = Math.hypot(direction[0], direction[1], direction[2]);
	return direction.map((value) => value / length);
});
const INDICES = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
const COLORS = [[1, 0, 0.5, 0.25], [0.2, 0.4, 0.6, 0.8], [0, 1, 0.75, 1], [0.5, 0.5, 0, 0]];
const DETAIL_OPTIONS = { vertexColorUsage: ToonVertexColorUsage.detail };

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
		materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.5, 0.25, 1, 1] } }],
		meshes: [{ primitives: [{ attributes: attributes, indices: indexAccessor, material: 0 }] }],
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

//==============================================================================
// 꼭짓점마다의 무늬 칸. (꼭짓점의 수 11 ~ 14)
//==============================================================================
function readDetails(arrays) {
	const details = [];
	for (let offset = 0; offset < arrays.vertexData.length; offset += VERTEX_FLOAT_COUNT) {
		details.push(Array.from(arrays.vertexData.slice(offset + 11, offset + 15)));
	}
	return details;
}

//==============================================================================
// 무늬 칸 말고 나머지 수가 같은지.
//==============================================================================
function isSameWithoutDetails(first, second) {
	if (first.vertexData.length !== second.vertexData.length) {
		return false;
	}
	for (let index = 0; index < first.vertexData.length; ++index) {
		const slot = index % VERTEX_FLOAT_COUNT;
		if (slot >= 11 && slot < 15) {
			continue;
		}
		if (!Object.is(first.vertexData[index], second.vertexData[index])) {
			return false;
		}
	}
	return isSameArray(first.indexData, second.indexData);
}

//==============================================================================
// 무늬 칸이 기대한 값인지. (꼭짓점마다 넷)
//==============================================================================
function checkDetails(details, expectedList, message) {
	checkEqual(details.length, expectedList.length, message + " 꼭짓점 수");
	details.forEach((detail, vertexIndex) => {
		for (let channel = 0; channel < 4; ++channel) {
			checkNear(detail[channel], expectedList[vertexIndex][channel], 1e-6, message + " 꼭짓점 " + vertexIndex + " 채널 " + channel);
		}
	});
}

const positionAttribute = { name: "POSITION", values: POSITIONS.flat(), componentType: 5126, type: "VEC3" };
const normalAttribute = { name: "NORMAL", values: NORMALS.flat(), componentType: 5126, type: "VEC3" };
const floatColorAttribute = { name: "COLOR_0", values: COLORS.flat(), componentType: 5126, type: "VEC4" };
const plainGlb = createGlb([positionAttribute, normalAttribute]);
const colorGlb = createGlb([positionAttribute, normalAttribute, floatColorAttribute]);

// 꼴을 주지 않거나 color 면 그대로.
const colorArrays = readGlbArrays(colorGlb);
check(isSameArray(readGlbArrays(plainGlb).vertexData, colorArrays.vertexData), "꼴이 없으면 COLOR_0 이 있어도 꼭짓점이 그대로");
check(isSameArray(colorArrays.vertexData, readGlbArrays(colorGlb, null, undefined, null).vertexData), "readOptions null 은 주지 않은 것과 같음");
check(isSameArray(colorArrays.vertexData, readGlbArrays(colorGlb, null, undefined, { vertexColorUsage: ToonVertexColorUsage.color }).vertexData), "vertexColorUsage color 는 주지 않은 것과 같음");
checkDetails(readDetails(colorArrays), COLORS.map(() => [0, 0, 0, 0]), "color 의 무늬 칸은 0");

// detail 이면 COLOR_0 의 RGBA 가 무늬 칸에.
const detailArrays = readGlbArrays(colorGlb, null, undefined, DETAIL_OPTIONS);
check(isSameWithoutDetails(colorArrays, detailArrays), "detail 은 무늬 칸 말고 그대로 (몸 색은 재질 색)");
checkDetails(readDetails(detailArrays), COLORS, "detail 의 무늬 칸은 COLOR_0");

// RGB 뿐이면 A 가 1, COLOR_0 이 없으면 모두 1.
const rgbGlb = createGlb([positionAttribute, normalAttribute, { name: "COLOR_0", values: COLORS.flatMap((color) => color.slice(0, 3)), componentType: 5126, type: "VEC3" }]);
checkDetails(readDetails(readGlbArrays(rgbGlb, null, undefined, DETAIL_OPTIONS)), COLORS.map((color) => [color[0], color[1], color[2], 1]), "RGB 뿐인 COLOR_0");
checkDetails(readDetails(readGlbArrays(plainGlb, null, undefined, DETAIL_OPTIONS)), COLORS.map(() => [1, 1, 1, 1]), "COLOR_0 이 없으면 흰색");

// 정규화 정수 색은 c / 255.
const byteValues = [255, 0, 128, 64, 51, 102, 153, 204, 0, 255, 191, 255, 128, 128, 0, 0];
const byteGlb = createGlb([positionAttribute, normalAttribute, { name: "COLOR_0", values: byteValues, componentType: 5121, type: "VEC4", normalized: true }]);
checkDetails(readDetails(readGlbArrays(byteGlb, null, undefined, DETAIL_OPTIONS)), COLORS.map((color, vertexIndex) => byteValues.slice(vertexIndex * 4, vertexIndex * 4 + 4).map((value) => value / 255)), "정수 색");

// 노멀이 없어 평평한 노멀로 푼 프리미티브는 삼각형 꼭짓점마다 따라 푼다.
const flatGlb = createGlb([positionAttribute, floatColorAttribute]);
checkDetails(readDetails(readGlbArrays(flatGlb, null, undefined, DETAIL_OPTIONS)), INDICES.map((index) => COLORS[index]), "평평한 노멀");

// readGlbNodeArrays 도 같다. (바깥선을 새로 짓는 꼴과 함께 줘도 무늬 칸이 같다)
checkDetails(readDetails(readGlbNodeArrays(colorGlb, null, undefined, DETAIL_OPTIONS).hull), COLORS, "readGlbNodeArrays");
check(isSameArray(readGlbNodeArrays(colorGlb).hull.vertexData, readGlbNodeArrays(colorGlb, null, undefined, { vertexColorUsage: ToonVertexColorUsage.color }).hull.vertexData), "readGlbNodeArrays 의 color 는 그대로");
checkDetails(readDetails(readGlbArrays(colorGlb, { width: 0.1, addedParts: ["hull"] }, undefined, DETAIL_OPTIONS)), COLORS, "바깥선을 새로 지어도");

// baseColor 면 COLOR_0 의 RGB 를 바탕색에 곱해 몸 색으로. (선형 값끼리 곱한 뒤 감마 곡선, 무늬 칸은 0)
const BASE_COLOR_OPTIONS = { vertexColorUsage: ToonVertexColorUsage.baseColor };
const BASE_COLOR_FACTOR = [0.5, 0.25, 1];
const readBodyColors = (arrays) => {
	const colors = [];
	for (let offset = 0; offset < arrays.vertexData.length; offset += VERTEX_FLOAT_COUNT) {
		colors.push(Array.from(arrays.vertexData.slice(offset + 6, offset + 9)));
	}
	return colors;
};
const checkBodyColors = (colors, expectedList, message) => {
	checkEqual(colors.length, expectedList.length, message + " 꼭짓점 수");
	colors.forEach((color, vertexIndex) => {
		for (let channel = 0; channel < 3; ++channel) {
			checkNear(color[channel], expectedList[vertexIndex][channel], 1e-6, message + " 꼭짓점 " + vertexIndex + " 채널 " + channel);
		}
	});
};
const expectBodyColor = (color) => {
	return [0, 1, 2].map((channel) => Math.pow(BASE_COLOR_FACTOR[channel] * color[channel], 1 / 2.2));
};
const baseColorArrays = readGlbArrays(colorGlb, null, undefined, BASE_COLOR_OPTIONS);
checkBodyColors(readBodyColors(baseColorArrays), COLORS.map(expectBodyColor), "baseColor 의 몸 색은 바탕색 x COLOR_0");
checkDetails(readDetails(baseColorArrays), COLORS.map(() => [0, 0, 0, 0]), "baseColor 의 무늬 칸은 0");
check(isSameArray(baseColorArrays.indexData, colorArrays.indexData), "baseColor 의 색인은 그대로");
check(isSameArray(readGlbArrays(plainGlb, null, undefined, BASE_COLOR_OPTIONS).vertexData, readGlbArrays(plainGlb).vertexData), "COLOR_0 이 없으면 baseColor 는 color 와 같음");
checkBodyColors(readBodyColors(readGlbArrays(flatGlb, null, undefined, BASE_COLOR_OPTIONS)), INDICES.map((index) => expectBodyColor(COLORS[index])), "baseColor 평평한 노멀");
checkBodyColors(readBodyColors(readGlbNodeArrays(colorGlb, null, undefined, BASE_COLOR_OPTIONS).hull), COLORS.map(expectBodyColor), "baseColor readGlbNodeArrays");

finish("glbvertexcolordetail");
