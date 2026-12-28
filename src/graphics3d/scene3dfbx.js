//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Matrix4 } from "../base/matrix4.js";
import { FbxLoader } from "./fbxloader.js";
import { FBX_PIVOT_NODE_NAME } from "./fbxpivot.js";
import { findProperty, readFbxObjectName, readNumberProperty, readVectorProperty } from "./fbxproperty.js";
import { isAbsolutePath, joinScenePath, readSceneDirectory } from "./scene3ddocument.js";
import { createQuaternionFromFbxEuler, MORPH_TARGET_MAXIMUM } from "./skinnedmodel.js";


//==============================================================================
// 씬의 모형 파일 가운데 FBX 를 씬의 약속에 맞추기. (안쪽용, Scene3D 가 부른다, GL 없음, 러스트 판 src/graphics3d/scene3dfbx.rs 와 같은 차례)
// - 읽기는 FbxLoader, 올리기는 SkinnedModel.parseFbxContent 다. 여기서는 그 사이의 중간 표현만 고친다.
// - 단위와 축: 파일의 GlobalSettings(UnitScaleFactor 는 단위 하나의 센티미터, UpAxis, FrontAxis)를 뿌리 노드 하나로 풀어 미터와 +Y 위, +Z 앞이 되게 한다. (glTF 와 같은 뜻, 적지 않은 파일은 센티미터와 +Y 위)
// - 스킨이 없는 메시: 제 노드 하나에 매인 스킨을 붙여 그리게 한다. (노드의 클립도 그대로 따라 움직인다, 3ds Max 의 Geometric 자리도 여기 담는다)
// - 바깥 텍스처: 파일에 든 그림이 없으면 적힌 상대 경로, 모형 옆의 같은 이름 차례로 찾는다. 찾지 못한 것은 그 그림 없이 그리고 글로 알린다.
// - 읽지 않는 것: 글로 저장한 FBX 는 까닭을 담아 던진다. 왼손 좌표, 사이 셰이프, 처음 보는 디포머, 구면 회전 차례, 부모의 크기를 달리 물려받는 노드는 되는 만큼 읽고 이름과 함께 알린다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const GLB_MAGIC = "glTF";
const BINARY_FBX_MAGIC = "Kaydara FBX Binary";
const HEAD_BYTE_COUNT = 1024; // 글로 저장한 FBX 인지 볼 앞머리.
const METER_PER_CENTIMETER = 0.01;

// 읽는 디포머의 종류.
const DEFORMER_TYPE_LIST = ["Skin", "Cluster", "BlendShape", "BlendShapeChannel"];

// 구면 회전 차례(SphericXYZ)의 번호.
const SPHERIC_ROTATION_ORDER = 6;

// 알림 하나에 이름을 다 적을 수.
const WARNING_NAME_COUNT = 5;

// 같은 크기로 볼 차이.
const SCALE_TOLERANCE = 1e-5;

const RADIAN_TO_DEGREE = 180 / System.Math.PI;

// 두 엔진이 모두 푸는 그림의 첫머리. ([자리, 바이트])
const IMAGE_MAGIC_LIST = [
	[0, [0x89, 0x50, 0x4e, 0x47]], // PNG
	[0, [0xff, 0xd8, 0xff]], // JPEG
	[8, [0x57, 0x45, 0x42, 0x50]], // WebP
	[0, [0x47, 0x49, 0x46, 0x38]], // GIF
	[0, [0x42, 0x4d]], // BMP
];

// 다 읽지 못한 것의 코드마다 알릴 글. (이름의 글, 경로의 글)
const WARNING_TEXT_TABLE = {
	noMesh: () => "그릴 메시가 없다. (뼈대나 애니메이션만 든 FBX)",
	textureMissing: (nameText, pathText) => `텍스처 ${nameText} 이(가) 없다. (찾은 자리: ${pathText})`,
	textureUnreadable: (nameText) => `텍스처 ${nameText} 은(는) 읽지 못하는 꼴이다. (PNG, JPEG, WebP, GIF, BMP 를 읽는다)`,
	leftHandedAxes: () => "왼손 좌표로 저장한 파일이다. 오른손 좌표로 읽어 좌우가 뒤집힌다",
	inBetweenShape: (nameText) => `블렌드 셰이프 ${nameText} 의 사이 셰이프는 읽지 않는다. (마지막 셰이프만 쓴다)`,
	unknownDeformer: (nameText) => `디포머 ${nameText} 은(는) 읽지 않는 종류다`,
	tooManyShapes: (nameText) => `노드 ${nameText} 의 블렌드 셰이프는 앞의 ${MORPH_TARGET_MAXIMUM} 개만 그린다`,
	sphericRotation: (nameText) => `노드 ${nameText} 의 회전 차례 SphericXYZ 는 읽지 않는다. (XYZ 로 읽는다)`,
	inheritType: (nameText) => `노드 ${nameText} 의 InheritType 은 읽지 않는다. (부모의 크기를 부모의 축으로 그대로 물려받는다)`,
};


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 모형 파일의 꼴. (확장자가 아니라 첫머리로 가른다)
//==============================================================================
/**
 * @param { Uint8Array } bytes - 모형 파일의 바이트.
 * @returns { string } "glb" 나 "fbx". (글로 저장한 FBX 이거나 모르는 꼴이면 까닭과 code (asciiFbx, unknownFormat)를 담아 던진다)
 */
export function readSceneModelFormat(bytes) {
	const headText = System.String.fromCharCode(...bytes.subarray(0, HEAD_BYTE_COUNT));
	if (headText.startsWith(GLB_MAGIC)) {
		return "glb";
	}
	if (headText.startsWith(BINARY_FBX_MAGIC)) {
		return "fbx";
	}
	if (headText.includes("FBXHeaderExtension") || (headText.trimStart().startsWith(";") && headText.includes("FBX"))) {
		throw System.Object.assign(new System.Error("글로 저장한 FBX 는 읽지 않는다. 이진(Binary) FBX 로 다시 내보낸다"), { code: "asciiFbx" });
	}
	throw System.Object.assign(new System.Error("GLB(.glb, .vrm)도 이진 FBX(.fbx)도 아니다"), { code: "unknownFormat" });
}

//==============================================================================
// FBX 를 읽어 씬의 약속에 맞춘 중간 표현.
//==============================================================================
/**
 * @param { ArrayBuffer } arrayBuffer - 이진 FBX 파일 전체.
 * @param { string } file - 씬 파일의 폴더에서 본 모형 파일의 경로. (바깥 텍스처를 찾을 자리)
 * @returns { Promise<{ sceneData: object, missingTextureList: Array<{ textureId: number, name: string, pathList: Array<string> }>, warningList: Array<{ code: string, nameList: Array<string>, pathList: Array<string>, text: string }> }> } SkinnedModel.parseFbxContent 에 줄 중간 표현과, 파일에 그림이 들지 않은 텍스처(찾을 경로의 차례), 알릴 것.
 */
export async function readSceneFbx(arrayBuffer, file) {
	const fbxLoader = new FbxLoader();
	const topNodeList = await fbxLoader.parseNodeRecords(arrayBuffer);
	const sceneData = await fbxLoader.interpret(topNodeList);
	const objectRecordById = new System.Map(topNodeList.find((node) => node.name === "Objects").children.map((record) => [record.properties[0].value, record]));
	const warningList = listUnreadParts(sceneData, topNodeList, objectRecordById);
	// 채널이 없는 스택은 클립이 아니다. (자세만 담는 프로그램이 남기는 빈 "Take 001")
	sceneData.animationList = sceneData.animationList.filter((animation) => animation.channels.length > 0);
	addRigidSkins(sceneData, objectRecordById);
	addRootNode(sceneData, topNodeList);
	if (sceneData.skinDeformerById.size === 0) {
		warningList.push(createWarning("noMesh"));
	}
	const missingTextureList = [];
	for (const textureId of listUsedTextureIds(sceneData)) {
		const texture = sceneData.textureById.get(textureId);
		const video = texture.videoId !== null ? sceneData.videoById.get(texture.videoId) : undefined;
		const nameList = [objectRecordById.get(textureId), video !== undefined ? objectRecordById.get(texture.videoId) : undefined].flatMap(readFileNames);
		const name = nameList.length > 0 ? fbxLoader.extractFileName(nameList[0]) : "";
		if (video !== undefined && video.contentBytes !== null && video.contentBytes.length > 0) {
			if (!isReadableImage(video.contentBytes)) {
				video.contentBytes = null;
				warningList.push(createWarning("textureUnreadable", [name]));
			}
			continue;
		}
		const directory = readSceneDirectory(file);
		const pathList = nameList.filter((path) => !isAbsolutePath(path.replaceAll("\\", "/"))).concat(nameList.map((path) => fbxLoader.extractFileName(path)));
		missingTextureList.push({ textureId: textureId, name: name, pathList: System.Array.from(new System.Set(pathList.map((path) => joinModelPath(directory, path)))) });
	}
	return { sceneData: sceneData, missingTextureList: missingTextureList, warningList: warningList };
}

//==============================================================================
// 찾아 온 바깥 텍스처의 그림을 중간 표현에 넣기.
//==============================================================================
/**
 * @param { object } sceneData - readSceneFbx 의 중간 표현.
 * @param { object } missingTexture - readSceneFbx 의 missingTextureList 의 칸.
 * @param { Uint8Array | null } bytes - 그림 파일의 바이트. (찾지 못했으면 null)
 * @returns { { code: string, nameList: Array<string>, pathList: Array<string>, text: string } | null } 알릴 것. (넣었으면 null)
 */
export function writeSceneFbxTexture(sceneData, missingTexture, bytes) {
	const { textureId, name, pathList } = missingTexture;
	if (bytes === null) {
		return createWarning("textureMissing", [name], pathList);
	}
	if (!isReadableImage(bytes)) {
		return createWarning("textureUnreadable", [name]);
	}
	sceneData.videoById.set(textureId, { contentBytes: bytes, filename: name });
	sceneData.textureById.get(textureId).videoId = textureId;
	return null;
}

//==============================================================================
// FBX 의 재질을 glTF 의 재질 꼴로. (씬의 재질이 모형 파일의 재질을 이어받을 때 읽는다, 차례는 SkinnedModel 의 재질 번호와 같다)
//==============================================================================
/**
 * @param { object } sceneData - 그림까지 넣은 중간 표현.
 * @returns { { json: { materials: Array<object>, textures: Array<object> }, imageBytesList: Array<Uint8Array> } } glTF 의 재질과 텍스처, textures 의 source 가 가리키는 그림. (아래 줄이 V 0 이라 뒤집어 올린다)
 */
export function createFbxMaterialJson(sceneData) {
	const textures = [];
	const imageBytesList = [];
	const textureIndexById = new System.Map();
	for (const textureId of listUsedTextureIds(sceneData)) {
		const video = sceneData.videoById.get(sceneData.textureById.get(textureId).videoId);
		if (video !== undefined && video.contentBytes !== null && video.contentBytes.length > 0) {
			textureIndexById.set(textureId, textures.length);
			textures.push({ source: imageBytesList.length });
			imageBytesList.push(video.contentBytes);
		}
	}
	const materials = System.Array.from(sceneData.materialById.values(), (fbxMaterial) => {
		const material = { name: fbxMaterial.name, doubleSided: true, alphaMode: fbxMaterial.opacity < 1 ? "BLEND" : "OPAQUE", pbrMetallicRoughness: { baseColorFactor: [...fbxMaterial.diffuseColor, fbxMaterial.opacity] } };
		if (textureIndexById.has(fbxMaterial.diffuseTextureId)) {
			material.pbrMetallicRoughness.baseColorTexture = { index: textureIndexById.get(fbxMaterial.diffuseTextureId) };
		}
		if (textureIndexById.has(fbxMaterial.normalTextureId)) {
			material.normalTexture = { index: textureIndexById.get(fbxMaterial.normalTextureId) };
		}
		return material;
	});
	return { json: { materials: materials, textures: textures }, imageBytesList: imageBytesList };
}

//==============================================================================
// 재질이 쓰는 텍스처의 id. (SkinnedModel 이 올리는 자리만, 재질 차례로 겹치지 않게)
//==============================================================================
function listUsedTextureIds(sceneData) {
	const textureIdSet = new System.Set();
	for (const material of sceneData.materialById.values()) {
		for (const textureId of [material.diffuseTextureId, material.normalTextureId, material.specularTextureId, material.glossTextureId]) {
			if (textureId !== null) {
				textureIdSet.add(textureId);
			}
		}
	}
	return System.Array.from(textureIdSet);
}

//==============================================================================
// Texture 나 Video 레코드에 적힌 파일 이름. (상대 경로가 먼저, 빈 것은 뺀다)
//==============================================================================
function readFileNames(record) {
	if (record === undefined) {
		return [];
	}
	return [["RelativeFilename"], ["FileName", "Filename"]].map((nameList) => {
		const child = record.children.find((node) => nameList.includes(node.name));
		return child !== undefined && child.properties.length > 0 ? child.properties[0].value : "";
	}).filter((path) => typeof path === "string" && path !== "");
}

//==============================================================================
// 모형 파일의 폴더에 경로 잇기. (모형이 주소틀이 있는 자리나 / 로 시작하는 자리면 그대로 뒤에 붙인다)
//==============================================================================
function joinModelPath(directory, path) {
	return isAbsolutePath(directory) ? `${directory}/${path.replaceAll("\\", "/")}` : joinScenePath(directory, path);
}

//==============================================================================
// 두 엔진이 모두 푸는 그림인지.
//==============================================================================
function isReadableImage(bytes) {
	return IMAGE_MAGIC_LIST.some(([offset, magic]) => magic.every((value, index) => bytes[offset + index] === value));
}

//==============================================================================
// 다 읽지 못한 것 하나. (부르는 쪽이 제 언어로 적게 코드와 이름을 따로 두고, 글에는 이름을 다섯까지만 적는다)
//==============================================================================
function createWarning(code, nameList = [], pathList = []) {
	const restText = nameList.length > WARNING_NAME_COUNT ? ` (모두 ${nameList.length} 개)` : "";
	const nameText = nameList.slice(0, WARNING_NAME_COUNT).map((name) => `"${name}"`).join(", ") + restText;
	return { code: code, nameList: nameList, pathList: pathList, text: WARNING_TEXT_TABLE[code](nameText, pathList.join(", ")) };
}

//==============================================================================
// 되는 만큼만 읽은 것. (읽지 않는 것의 종류마다 하나, 파일에 적힌 이름과 함께)
//==============================================================================
function listUnreadParts(sceneData, topNodeList, objectRecordById) {
	const warningList = [];
	const readName = (id) => readFbxObjectName(objectRecordById.get(id).properties[1]?.value ?? "");
	const addWarning = (code, nameList) => {
		if (nameList.length > 0) {
			warningList.push(createWarning(code, nameList));
		}
	};

	const settingsRecord = topNodeList.find((node) => node.name === "GlobalSettings");
	const [up, front, coord] = [["UpAxis", 1], ["FrontAxis", 2], ["CoordAxis", 0]].map(([name, defaultAxis]) => readAxis(settingsRecord, name, defaultAxis));
	const right = crossAxes(up, front);
	if (findProperty(settingsRecord, "CoordAxis") !== undefined && right.reduce((sum, value, index) => sum + value * coord[index], 0) < 0) {
		warningList.push(createWarning("leftHandedAxes"));
	}

	const deformerIdList = System.Array.from(objectRecordById.keys()).filter((id) => objectRecordById.get(id).name === "Deformer");
	const readDeformerType = (id) => objectRecordById.get(id).properties[2]?.value ?? "";
	const shapeCountByChannel = new System.Map();
	for (const connection of topNodeList.find((node) => node.name === "Connections").children) {
		const [type, sourceId, destinationId] = connection.properties.map((property) => property.value);
		const sourceRecord = objectRecordById.get(sourceId);
		if (type === "OO" && sourceRecord !== undefined && sourceRecord.name === "Geometry" && sourceRecord.properties[2]?.value === "Shape") {
			shapeCountByChannel.set(destinationId, (shapeCountByChannel.get(destinationId) ?? 0) + 1);
		}
	}
	addWarning("inBetweenShape", deformerIdList.filter((id) => readDeformerType(id) === "BlendShapeChannel" && shapeCountByChannel.get(id) > 1).map(readName));
	addWarning("unknownDeformer", deformerIdList.filter((id) => !DEFORMER_TYPE_LIST.includes(readDeformerType(id))).map((id) => `${readName(id)} (${readDeformerType(id)})`));
	addWarning("tooManyShapes", sceneData.nodeList.filter((node) => (sceneData.geometryById.get(node.geometryId)?.morphTargets?.length ?? 0) > MORPH_TARGET_MAXIMUM).map((node) => node.name));

	const modelList = sceneData.nodeList.filter((node) => node.name !== FBX_PIVOT_NODE_NAME).map((node) => ({ node, record: objectRecordById.get(node.id) }));
	addWarning("sphericRotation", modelList.filter(({ record }) => readNumberProperty(record, "RotationOrder", 0) === SPHERIC_ROTATION_ORDER).map(({ node }) => node.name));
	addWarning("inheritType", modelList.filter(({ node, record }) => isScaleInheritedOtherwise(sceneData, node, record)).map(({ node }) => node.name));
	return warningList;
}

//==============================================================================
// 부모의 크기를 엔진과 달리 물려받는 노드인지. (InheritType 2 는 부모의 크기를 받지 않고, 0 은 부모의 크기를 제 축으로 받는다)
//==============================================================================
function isScaleInheritedOtherwise(sceneData, node, record) {
	const { nodeList, nodeIdToIndex, animationList } = sceneData;
	const inheritType = readNumberProperty(record, "InheritType", 0);
	const parentNode = nodeList[nodeIdToIndex.get(node.parentId)];
	const pivotNode = parentNode !== undefined && parentNode.name === FBX_PIVOT_NODE_NAME ? parentNode : undefined;
	const scaledNode = pivotNode !== undefined ? nodeList[nodeIdToIndex.get(pivotNode.parentId)] : parentNode;
	if (scaledNode === undefined || (inheritType !== 0 && inheritType !== 2)) {
		return false;
	}
	const listValues = (candidate, path) => animationList.flatMap((animation) => animation.channels).filter((channel) => nodeList[channel.nodeIndex] === candidate && channel.path === path).flatMap((channel) => System.Array.from(channel.values));
	const scaleValues = [...scaledNode.scale, ...listValues(scaledNode, "scale")];
	const isDifferent = (left, right) => System.Math.abs(left - right) > SCALE_TOLERANCE;
	if (inheritType === 2) {
		return scaleValues.some((value) => isDifferent(value, 1));
	}
	const isTurned = pivotNode !== undefined || [...node.rotationEulerDegrees, ...node.preRotationDegrees, ...listValues(node, "rotation")].some((value) => value !== 0);
	return isTurned && scaleValues.some((value, index) => isDifferent(value, scaleValues[index - index % 3]));
}

//==============================================================================
// 스킨이 없는 메시에 제 노드 하나만 따르는 스킨 붙이기. (역바인드 자리는 3ds Max 의 Geometric 이동, 회전, 배율)
// - 지오메트리 하나를 노드 여럿이 나눠 쓰기도 하므로 노드마다 노드의 id 로 새 칸을 만든다. (FBX 의 id 는 파일 안에서 하나뿐이다)
//==============================================================================
function addRigidSkins(sceneData, objectRecordById) {
	for (const node of sceneData.nodeList) {
		const geometry = node.geometryId !== null && node.skinId === null ? sceneData.geometryById.get(node.geometryId) : undefined;
		if (geometry === undefined) {
			continue;
		}
		const record = objectRecordById.get(node.id);
		const translation = readVectorProperty(record, "GeometricTranslation", [0, 0, 0]);
		const rotation = readVectorProperty(record, "GeometricRotation", [0, 0, 0]);
		const scale = readVectorProperty(record, "GeometricScaling", [1, 1, 1]);
		const matrix = Matrix4.createIdentity();
		matrix.translate(translation[0], translation[1], translation[2]);
		matrix.multiply(Matrix4.createRotationFromQuaternion(createQuaternionFromFbxEuler(rotation[0], rotation[1], rotation[2])));
		matrix.scale(scale[0], scale[1], scale[2]);
		sceneData.geometryById.set(node.id, geometry);
		sceneData.skinDeformerById.set(node.id, { clusterIds: [node.id], geometryId: node.id });
		sceneData.clusterById.set(node.id, {
			vertexIndices: System.Array.from({ length: geometry.originalVertexCount }, (value, index) => index),
			weights: new System.Array(geometry.originalVertexCount).fill(1),
			transform: System.Array.from(matrix.getElements()),
			transformLink: null,
			boneNodeId: node.id,
		});
		node.geometryId = node.id;
		node.skinId = node.id;
	}
}

//==============================================================================
// 파일의 단위와 축을 푸는 뿌리 노드 얹기. (목록 끝에 더해 앞의 노드 번호는 그대로다)
//==============================================================================
function addRootNode(sceneData, topNodeList) {
	const record = topNodeList.find((node) => node.name === "GlobalSettings");
	const unitScale = readNumberProperty(record, "UnitScaleFactor", 1) * METER_PER_CENTIMETER;
	sceneData.nodeList.push({
		id: 0,
		name: "",
		isBone: false,
		translation: [0, 0, 0],
		rotationEulerDegrees: readAxisRotation(readAxis(record, "UpAxis", 1), readAxis(record, "FrontAxis", 2)),
		preRotationDegrees: [0, 0, 0],
		scale: [unitScale, unitScale, unitScale],
		geometryId: null,
		skinId: null,
		materialIds: [],
		childIndices: sceneData.rootNodeIndices,
		parentId: null,
	});
	sceneData.rootNodeIndices = [sceneData.nodeList.length - 1];
}

//==============================================================================
// GlobalSettings 의 축 하나. ([x, y, z], 한 칸만 1 이나 -1)
//==============================================================================
function readAxis(settingsRecord, name, defaultAxis) {
	const axis = readNumberProperty(settingsRecord, name, defaultAxis);
	const sign = readNumberProperty(settingsRecord, name + "Sign", 1);
	return [0, 1, 2].map((index) => index === axis ? sign : 0);
}

//==============================================================================
// 두 축의 외적.
//==============================================================================
function crossAxes(left, right) {
	return [left[1] * right[2] - left[2] * right[1], left[2] * right[0] - left[0] * right[2], left[0] * right[1] - left[1] * right[0]];
}

//==============================================================================
// 파일의 위와 앞을 +Y 와 +Z 로 돌리는 오일러 각. (도, X 먼저, 위와 앞이 곧지 않은 파일은 돌리지 않는다)
//==============================================================================
/**
 * @param { Array<number> } up - 위쪽 축. ([x, y, z], 한 칸만 1 이나 -1)
 * @param { Array<number> } front - 앞쪽 축.
 * @returns { Array<number> } [x, y, z] 도.
 */
function readAxisRotation(up, front) {
	const right = crossAxes(up, front);
	if (right.every((value) => value === 0)) {
		return [0, 0, 0];
	}
	// 줄이 right, up, front 인 회전 행렬 = Rz x Ry x Rx.
	if (front[0] !== 0) {
		return [System.Math.atan2(-up[2], up[1]) * RADIAN_TO_DEGREE, -front[0] * 90, 0];
	}
	return [System.Math.atan2(front[1], front[2]) * RADIAN_TO_DEGREE, 0, System.Math.atan2(up[0], right[0]) * RADIAN_TO_DEGREE];
}
