//==============================================================================
// FBX 의 블렌드 셰이프 시험. (node tests/graphics3d/fbxrig.test.mjs)
// - 러스트 판 짝: src/graphics3d/fbxblendshape.rs 의 시험. (같은 바이트의 파일과 같은 기대값)
// - GL 없이 SkinnedModel.createWithoutShaderProgram 으로 해석과 update 만 쓴다.
//==============================================================================
import { retargetFbxMorphChannel } from "../../src/graphics3d/fbxblendshape.js";
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { readSceneFbx } from "../../src/graphics3d/scene3dfbx.js";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";
import { createTestFbx } from "./fbxfixture.mjs";
import { SHAPE_LIST, createMorphFbx } from "./fbxrigfixture.mjs";

const toArrayBuffer = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
const VERTEX_LIST = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0], [2, 1, 0]];

// 블렌드 셰이프: 코너마다 제어점의 델타, 채널의 이름, DeformPercent / FullWeights, 재질로 나눈 부분 메시. (씬 파일의 읽기도 같다)
for (const isScene of [false, true]) {
	const buffer = toArrayBuffer(createMorphFbx());
	const sceneData = isScene ? (await readSceneFbx(buffer, "morph.fbx")).sceneData : await new FbxLoader().parse(buffer);
	const geometry = sceneData.geometryById.get(sceneData.nodeList[0].geometryId);
	const label = isScene ? "씬의 " : "";
	checkJson(geometry.morphTargets.map(({ name, weight }) => [name, weight]), [["Smile", 0.25], ["Blink", 0.2], ["Frown", 0]], label + "모프 타깃의 이름과 처음 가중치");
	const shapeList = [SHAPE_LIST[0], SHAPE_LIST[2], SHAPE_LIST[3]];
	const readDeltas = (values, indices) => Array.from(geometry.originalVertexIndices).flatMap((vertexIndex) => indices.includes(vertexIndex) ? values.slice(indices.indexOf(vertexIndex) * 3, indices.indexOf(vertexIndex) * 3 + 3) : [0, 0, 0]);
	shapeList.forEach((shape, index) => {
		checkJson(Array.from(geometry.morphTargets[index].positionDeltas), Array.from(new Float32Array(readDeltas(shape.positions, shape.indices))), `${label}${shape.name} 의 자리 델타`);
		checkJson(geometry.morphTargets[index].normalDeltas !== null ? Array.from(geometry.morphTargets[index].normalDeltas) : null, shape.normals !== null ? Array.from(new Float32Array(readDeltas(shape.normals, shape.indices))) : null, `${label}${shape.name} 의 노멀 델타`);
	});
	checkJson(sceneData.animationList[0].channels.map(({ nodeIndex, path, times, values }) => [nodeIndex, path, Array.from(times), Array.from(values)]), [[0, "weights", [0, 0.5, 1], [0, 1, 0, 0.5, 1, 0, 1, 0, 0]]], label + "가중치 채널");
	if (isScene) {
		const skinnedModel = SkinnedModel.createWithoutShaderProgram();
		const { meshDescriptionList } = skinnedModel.interpretFbxContent(sceneData);
		checkJson(meshDescriptionList.map((mesh) => [mesh.materialName, mesh.positions.length / 3, mesh.morphTargets.length, Array.from(mesh.morphWeights)]), [["Left", 6, 3, Array.from(new Float32Array([0.25, 0.2, 0]))], ["Right", 3, 3, Array.from(new Float32Array([0.25, 0.2, 0]))]], "재질로 나눈 부분 메시의 모프");
		for (const mesh of meshDescriptionList) {
			for (let cornerIndex = 0; cornerIndex < mesh.positions.length / 3; ++cornerIndex) {
				const vertexIndex = VERTEX_LIST.findIndex((vertex) => vertex.every((value, axis) => value === mesh.positions[cornerIndex * 3 + axis]));
				const shapeIndex = SHAPE_LIST[0].indices.indexOf(vertexIndex);
				checkNear(mesh.morphTargets[0].positionDeltas.slice(cornerIndex * 3, cornerIndex * 3 + 3), shapeIndex === -1 ? [0, 0, 0] : SHAPE_LIST[0].positions.slice(shapeIndex * 3, shapeIndex * 3 + 3), 1e-7, "부분 메시의 코너마다 델타");
			}
			check(mesh.morphTargets[1].normalDeltas === null, "노멀이 없는 셰이프의 노멀 델타");
		}
	}
}

// 다른 파일의 가중치 채널: 이름으로 다시 맞춘다. (없는 타깃은 0, 맞는 이름이 없으면 null)
{
	const { animationList } = await new FbxLoader().parse(toArrayBuffer(createMorphFbx({ isReversed: true })));
	const [channel] = animationList[0].channels;
	checkJson(Array.from(channel.values), [0, 1, 0, 0, 1, 0.5, 0, 0, 1], "차례를 뒤집은 파일의 가중치 채널");
	const retargetedChannel = retargetFbxMorphChannel(channel, ["Frown", "Blink", "Wink"], ["Smile", "Blink", "Frown", "Wink"]);
	checkJson([retargetedChannel.nodeIndex, retargetedChannel.path, Array.from(retargetedChannel.values)], [0, "weights", [0, 1, 0, 0, 0, 1, 0, 0.5, 0, 0, 0, 1]], "이름으로 맞춘 가중치 채널");
	checkEqual(retargetFbxMorphChannel(channel, ["Frown", "Blink", "Wink"], ["Smile"]), null, "맞는 이름이 없는 채널");
}

// 셰이프가 없는 지오메트리에는 칸을 더하지 않는다.
{
	const sceneData = await new FbxLoader().parse(toArrayBuffer(createTestFbx()));
	checkEqual(Array.from(sceneData.geometryById.values()).some((geometry) => geometry.morphTargets !== undefined), false, "셰이프가 없는 지오메트리");
}

finish("FBX 블렌드 셰이프");
