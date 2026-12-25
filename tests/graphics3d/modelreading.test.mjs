//==============================================================================
// 예제 FBX, glb 읽기 결과 요약값 시험. (node tests/graphics3d/modelreading.test.mjs)
// - 러스트 판 짝: src/graphics3d/fbxloader.rs 의 mannequin_fbx_materials_from_examples, walk_fbx_from_examples,
//   src/graphics3d/skinnedmodel.rs 의 fox_glb_from_examples.
// - 파일은 examples/ancientmountain/assets 의 mannequin.fbx, anims/walk.fbx, fox.glb. (러스트 판도 이 자리를 읽는다)
// - GL 없이 SkinnedModel.createWithoutShaderProgram 으로 해석과 update 만 쓴다. (텍스처 PNG 풀기는 브라우저 일이라 머리 글만 본다)
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { encodeVertexColors } from "../../src/graphics3d/skinnedmodelmesh.js";
import { ColorSpace } from "../../src/core/graphic/colorspace.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";

const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const exampleAssetPath = path.join(repositoryPath, "examples/ancientmountain/assets");

function readArrayBuffer(filePath) {
	const fileBuffer = fs.readFileSync(filePath);
	return fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength);
}

// 예제 마네킹: 재질 M_Main, M_Joints 둘, 재질마다 삼각형 수.
{
	const sceneData = await new FbxLoader().parse(readArrayBuffer(path.join(exampleAssetPath, "mannequin.fbx")));
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	const { meshDescriptionList, materialDescriptionList } = skinnedModel.interpretFbxContent(sceneData);
	checkEqual(materialDescriptionList.length, 2, "마네킹 재질 수");
	checkJson(meshDescriptionList.map((meshDescription) => [meshDescription.materialName, meshDescription.positions.length / 9]), [["M_Main", 5732], ["M_Joints", 8012]], "마네킹 재질마다 삼각형 수");
	checkJson(materialDescriptionList.map((description) => [description.opacity, description.alphaMode, description.isDoubleSided]), [[1, null, true], [1, null, true]], "마네킹 재질의 면과 알파 (FBX 는 양면)");
}

// FBX 재질의 불투명도: Opacity 가 먼저, 없으면 1 - 비침 배 x 비침 색의 평균. (비침 색이 검으면 비침 배만으로는 비치지 않는다)
{
	const createMaterialNode = (id, propertyList) => ({
		name: "Material",
		properties: [{ value: id }, { value: "M" + id }],
		children: [{ name: "Properties70", properties: [], children: propertyList.map(([key, ...values]) => ({ name: "P", properties: [key, "", "", "A", ...values].map((value) => ({ value: value })), children: [] })) }],
	});
	const nodeList = [
		createMaterialNode(1, []),
		createMaterialNode(2, [["Opacity", 0.25], ["TransparencyFactor", 1], ["TransparentColor", 1, 1, 1]]),
		createMaterialNode(3, [["TransparencyFactor", 0.5], ["TransparentColor", 1, 1, 0.5]]),
		createMaterialNode(4, [["TransparencyFactor", 1]]),
		createMaterialNode(5, [["Opacity", -1]]),
	];
	const materialById = new FbxLoader().interpretMaterials({ children: nodeList }, [], new Map());
	checkNear([1, 2, 3, 4, 5].map((id) => materialById.get(id).opacity), [1, 0.25, 1 - 0.5 * 2.5 / 3, 1, 0], 1e-12, "FBX 재질의 불투명도");
}

// glTF 재질의 면과 알파 칸, 꼭짓점 색. (testdata/skinnedmaterial.glb, 처음 값은 명세대로 한 면, OPAQUE, 문턱 0.5, 색은 선형 RGBA 로 0 ~ 1)
{
	const { json, binaryBuffer } = SkinnedModel.readGlbChunks(readArrayBuffer(path.join(repositoryPath, "tests/graphics3d/testdata/skinnedmaterial.glb")));
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	const { meshDescriptionList, materialDescriptionList } = skinnedModel.interpretContent(json, binaryBuffer);
	const readRow = (name) => {
		const description = materialDescriptionList[json.materials.findIndex((material) => material.name === name)];
		return [description.opacity, description.alphaMode, description.alphaCutoff, description.isDoubleSided];
	};
	checkJson(["Opaque", "Mask", "MaskFactor", "MaskAll", "Blend", "DoubleBack"].map(readRow), [[0.25, "OPAQUE", 0.5, false], [1, "MASK", 0.5, false], [0.5, "MASK", 0.3, false], [1, "MASK", 1.5, false], [0.5, "BLEND", 0.5, false], [1, "OPAQUE", 0.5, true]], "glTF 재질의 면과 알파 칸");
	const readColors = (meshIndex) => meshDescriptionList[meshIndex].vertexColors;
	checkEqual(readColors(0), null, "꼭짓점 색이 없는 메시");
	checkNear(Array.from(readColors(9).subarray(0, 8)), [0, 0, 0, 0, 1, 1, 1, 0], 0, "실수 VEC4 꼭짓점 색");
	checkNear(Array.from(readColors(10).subarray(0, 8)), [1, 1, 1, 0, 1, 1, 1, 1], 0, "정수 VEC4 꼭짓점 색");
	checkNear(Array.from(readColors(11).subarray(0, 4)), [1, 32768 / 65535, 0, 1], 1e-7, "정수 VEC3 꼭짓점 색 (알파 1)");
	checkEqual(readColors(14).length, meshDescriptionList[14].positions.length / 3 * 4, "평평한 노멀로 푼 메시의 꼭짓점 색 수");
}

// 꼭짓점 색의 바이트. (rgb 는 엔진 색 공간의 곡선, 알파는 그대로, 범위 밖은 자른다)
checkJson(Array.from(encodeVertexColors([0, 0.5, 1, 0.5, -1, 2, 0.002, 0.25], ColorSpace.gamma)), [0, 186, 255, 128, 0, 255, 15, 64], "감마 색 공간의 꼭짓점 색");
checkJson(Array.from(encodeVertexColors([0, 0.5, 1, 0.5, -1, 2, 0.002, 0.25], ColorSpace.linear)), [0, 188, 255, 128, 0, 255, 7, 64], "선형 색 공간의 꼭짓점 색");

// 걷기 FBX: 7.4 형식, 최상위 노드, 본 계층, 걷기 스택, 이름 매칭으로 붙인 이동 없는 클립.
{
	const walkArrayBuffer = readArrayBuffer(path.join(exampleAssetPath, "anims/walk.fbx"));
	checkEqual(FbxLoader.readVersion(walkArrayBuffer), 7400, "walk.fbx 판");
	const topNodeList = await new FbxLoader().parseNodeRecords(walkArrayBuffer);
	const topNodeNameList = topNodeList.map((node) => node.name);
	for (const topNodeName of ["FBXHeaderExtension", "Objects", "Connections"]) {
		check(topNodeNameList.includes(topNodeName), "최상위 노드 " + topNodeName);
	}
	const sceneData = await new FbxLoader().interpret(topNodeList);
	const hipsIndex = sceneData.nodeList.findIndex((node) => node.name === "pelvis");
	check(hipsIndex >= 0, "pelvis 노드");
	checkEqual(sceneData.nodeList[hipsIndex].isBone, true, "pelvis 는 본");
	check(sceneData.animationList.length > 0, "애니메이션 있음");
	const walkAnimation = sceneData.animationList.reduce((best, animation) => animation.channels.length > best.channels.length ? animation : best);
	check(walkAnimation.channels.length > 10, "걷기 채널 수 " + walkAnimation.channels.length);
	check(walkAnimation.duration > 0.5 && walkAnimation.duration < 10, "걷기 길이 " + walkAnimation.duration);
	check(walkAnimation.channels.some((channel) => channel.nodeIndex === hipsIndex && channel.path === "translation"), "pelvis 이동 채널");
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretFbxContent(sceneData);
	const originalAnimationCount = skinnedModel.getAnimationList().length;
	skinnedModel.addAnimationsFromFbxSceneData(sceneData, "WalkInPlace", true);
	const animationList = skinnedModel.getAnimationList();
	check(animationList.length > originalAnimationCount, "클립 붙임");
	const addedClip = animationList[animationList.length - 1];
	checkEqual(addedClip.name, "WalkInPlace", "붙인 클립 이름");
	check(addedClip.channels.every((channel) => channel.path !== "translation"), "붙인 클립에 이동 없음");
	skinnedModel.playAnimation("WalkInPlace", 0);
	skinnedModel.update(0.4);
	check(Array.from(skinnedModel.getNodeList()[hipsIndex].worldMatrix.getElements()).every((value) => Number.isFinite(value)), "pelvis 전역 행렬 유한");
}

// 여우 glb: 조인트 24, 클립 Survey/Walk/Run, 노멀과 인덱스 없음(glTF 2.0 명세대로 평평한 노멀), PNG 텍스처, 걷기 중간 조인트 행렬은 바인드 포즈와 다르다.
{
	const { json, binaryBuffer } = SkinnedModel.readGlbChunks(readArrayBuffer(path.join(exampleAssetPath, "fox.glb")));
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	const { meshDescriptionList, materialDescriptionList } = skinnedModel.interpretContent(json, binaryBuffer);
	checkJson(skinnedModel.getAnimationNameList(), ["Survey", "Walk", "Run"], "여우 클립 이름");
	checkEqual(skinnedModel.getSkinList()[0].jointNodeIndices.length, 24, "여우 조인트 수");
	checkEqual(meshDescriptionList.length, 1, "여우 메시 수");
	const foxMesh = meshDescriptionList[0];
	const foxPrimitive = json.meshes[0].primitives[0];
	check(foxPrimitive.attributes.NORMAL === undefined && foxPrimitive.indices === undefined, "여우 GLB 는 노멀과 인덱스 없음");
	check(foxMesh.indices === null, "여우 인덱스 없음");
	checkEqual(foxMesh.positions.length / 3, foxMesh.weights.length / 4, "정점 수와 가중치 수");
	checkEqual(foxMesh.normals.length, foxMesh.positions.length, "여우 평평한 노멀 수");
	checkNear(Math.hypot(foxMesh.normals[0], foxMesh.normals[1], foxMesh.normals[2]), 1, 1e-6, "여우 평평한 노멀 길이");
	checkNear(Array.from(foxMesh.normals.subarray(3, 9)), Array.from(foxMesh.normals.subarray(0, 3)).concat(Array.from(foxMesh.normals.subarray(0, 3))), 0, "여우 평평한 노멀은 삼각형의 세 꼭짓점이 같다");
	// 번호 없는 메시는 꼭짓점마다 삼각형 하나라 부드러운 노멀(업로드 때 노멀이 없는 서술에 짓는 것)도 면 노멀이다.
	const normals = skinnedModel.generateSmoothNormals(foxMesh.positions, null);
	checkNear(Math.hypot(normals[0], normals[1], normals[2]), 1, 1e-4, "부드러운 노멀 길이");
	checkNear(Array.from(normals), Array.from(foxMesh.normals), 1e-5, "번호 없는 메시의 부드러운 노멀은 평평한 노멀");
	const baseColorImage = materialDescriptionList[0].baseColorImage;
	checkEqual(baseColorImage.mimeType, "image/png", "여우 텍스처 형식");
	checkJson(Array.from(new Uint8Array(baseColorImage.bytes.buffer || baseColorImage.bytes, baseColorImage.bytes.byteOffset || 0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], "여우 텍스처 PNG 머리");
	skinnedModel.playAnimation("Walk", 0);
	skinnedModel.update(0);
	const restMatrixArray = Array.from(skinnedModel.getSkinList()[0].jointMatrixArray);
	skinnedModel.update(0.3);
	const walkMatrixArray = Array.from(skinnedModel.getSkinList()[0].jointMatrixArray);
	check(walkMatrixArray.every((value) => Number.isFinite(value)), "걷기 조인트 행렬 유한");
	check(restMatrixArray.some((restValue, index) => Math.abs(restValue - walkMatrixArray[index]) > 1e-3), "걷기 조인트 행렬은 바인드 포즈와 다름");
}

finish("tests/graphics3d/modelreading.test.mjs");
