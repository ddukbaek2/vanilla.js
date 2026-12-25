//==============================================================================
// 스킨 모형의 지금 자세 경계 구 시험. (node tests/graphics3d/skinnedmodelbounds.test.mjs, GL 없이)
// - 여우(fox.glb)와 마네킹(mannequin_female.glb)의 클립을 여러 시각에서 멈추고, 관절 행렬로 옮긴 꼭짓점이 모두 경계 구 안에 드는지 본다. (SkinnedModel 이 공통 그리기 길에서 화면 밖을 거르고 점광과 프로브를 고르는 구)
// - 구가 얼마나 헐거운지도 잰다. 꼭짓점을 두른 구(상자의 가운데)의 반지름에 견준 배와, 바인드 자세 구의 1.5 배(툰 GLB 읽기가 뼈대 모형에 쓰는 값)와 관절 자리만 두른 구를 같이 찍는다.
// - 기울거나 배율이 다른 관절 행렬, 가중치 합이 1 이 아닌 꼭짓점, 모프 타깃(가중치 1 과 2)에서도 안에 든다.
// - 러스트 판 src/graphics3d/skinnedmodelmesh.rs 의 시험과 같은 모형, 같은 시각, 같은 값이다.
//==============================================================================
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { check, finish } from "../testcheck.mjs";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { readJointBounds, readMorphReach, writePoseBounds } from "../../src/graphics3d/skinnedmodelmesh.js";

const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");

//==============================================================================
// 관절 행렬과 모프 가중치로 옮긴 꼭짓점 목록.
//==============================================================================
function skinPositions(meshDescription, jointMatrixArray, morphWeights = []) {
	const { positions, joints, weights, morphTargets } = meshDescription;
	const skinned = new Float64Array(positions.length);
	for (let vertexIndex = 0; vertexIndex < positions.length / 3; ++vertexIndex) {
		const position = [0, 1, 2].map((axis) => positions[vertexIndex * 3 + axis] + morphWeights.reduce((sum, weight, targetIndex) => sum + weight * morphTargets[targetIndex].positionDeltas[vertexIndex * 3 + axis], 0));
		for (let slotIndex = 0; slotIndex < 4; ++slotIndex) {
			const weight = weights[vertexIndex * 4 + slotIndex];
			const offset = joints[vertexIndex * 4 + slotIndex] * 16;
			for (let axis = 0; axis < 3 && weight !== 0; ++axis) {
				skinned[vertexIndex * 3 + axis] += weight * (jointMatrixArray[offset + axis] * position[0] + jointMatrixArray[offset + 4 + axis] * position[1] + jointMatrixArray[offset + 8 + axis] * position[2] + jointMatrixArray[offset + 12 + axis]);
			}
		}
	}
	return skinned;
}

//==============================================================================
// 점들을 두른 구. (상자의 가운데)
//==============================================================================
function readSphere(points) {
	const minimum = [Infinity, Infinity, Infinity];
	const maximum = [-Infinity, -Infinity, -Infinity];
	points.forEach((value, index) => {
		minimum[index % 3] = Math.min(minimum[index % 3], value);
		maximum[index % 3] = Math.max(maximum[index % 3], value);
	});
	const center = [0, 1, 2].map((axis) => (minimum[axis] + maximum[axis]) * 0.5);
	return { center, radius: readReach(points, center) };
}

//==============================================================================
// 자리에서 가장 먼 점까지의 거리.
//==============================================================================
function readReach(points, center) {
	let reach = 0;
	for (let offset = 0; offset < points.length; offset += 3) {
		reach = Math.max(reach, Math.hypot(points[offset] - center[0], points[offset + 1] - center[1], points[offset + 2] - center[2]));
	}
	return reach;
}

const createMesh = (morphWeights = []) => ({ boundingCenter: [0, 0, 0], boundingRadius: 0, morphWeights });

for (const [name, filePath, expectedCount] of [["fox", "examples/ancientmountain/assets/fox.glb", 1], ["mannequin", "examples/ancientmountain/assets/mannequin_female.glb", 2]]) {
	const fileBytes = fs.readFileSync(path.join(repositoryPath, filePath));
	const glbChunks = SkinnedModel.readGlbChunks(fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.length));
	const model = SkinnedModel.createWithoutShaderProgram();
	const { meshDescriptionList } = model.interpretContent(glbChunks.json, glbChunks.binaryBuffer);
	check(meshDescriptionList.length === expectedCount, `${name}: 드로어블 ${meshDescriptionList.length}`);
	const boundsList = meshDescriptionList.map((meshDescription) => readJointBounds(meshDescription));
	const bindSphereList = meshDescriptionList.map((meshDescription) => readSphere(meshDescription.positions));
	const ratio = { minimum: Infinity, maximum: 0, sum: 0, count: 0, bindOutside: 0, jointOutside: 0 };
	for (const clipName of model.getAnimationNameList()) {
		model.playAnimation(clipName, 0);
		for (let sampleIndex = 0; sampleIndex < 12; ++sampleIndex) {
			model.update(0.125);
			meshDescriptionList.forEach((meshDescription, drawableIndex) => {
				const skin = model.getSkinList()[meshDescription.skinIndex];
				const mesh = createMesh();
				writePoseBounds(mesh, boundsList[drawableIndex], skin.jointMatrixArray, 0);
				const points = skinPositions(meshDescription, skin.jointMatrixArray);
				const reach = readReach(points, mesh.boundingCenter);
				check(reach <= mesh.boundingRadius * 1.000001, `${name} ${clipName} ${sampleIndex} 드로어블 ${drawableIndex}: 가장 먼 꼭짓점 ${reach} 이 경계 구 ${mesh.boundingRadius} 안`);
				const sphere = readSphere(points);
				const value = mesh.boundingRadius / sphere.radius;
				ratio.minimum = Math.min(ratio.minimum, value);
				ratio.maximum = Math.max(ratio.maximum, value);
				ratio.sum += value;
				ratio.count += 1;
				ratio.bindOutside += readReach(points, bindSphereList[drawableIndex].center) > bindSphereList[drawableIndex].radius * 1.5 ? 1 : 0;
				const jointPoints = skin.jointNodeIndices.flatMap((nodeIndex) => Array.from(model.getNodeList()[nodeIndex].worldMatrix.getElements().subarray(12, 15)));
				const jointSphere = readSphere(jointPoints);
				ratio.jointOutside += readReach(points, jointSphere.center) > jointSphere.radius ? 1 : 0;
			});
		}
	}
	console.log(`${name}: 자세 ${ratio.count}, 꼭짓점을 두른 구에 견준 반지름 평균 ${(ratio.sum / ratio.count).toFixed(4)} 배 (${ratio.minimum.toFixed(4)} ~ ${ratio.maximum.toFixed(4)}), 바인드 자세 구의 1.5 배에서 벗어난 자세 ${ratio.bindOutside}, 관절 자리만 두른 구에서 벗어난 자세 ${ratio.jointOutside}`);
	check(ratio.sum / ratio.count < 1.25, `${name}: 헐거움 평균 ${(ratio.sum / ratio.count).toFixed(4)}`);
}

// 기울고 배율이 다른 관절, 가중치 합이 1 이 아닌 꼭짓점, 모프.
const synthetic = {
	positions: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, -1, -1, 0.5, 2, 1, -1, 0.5, 0.5, 0.5]),
	joints: new Uint16Array([0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0]),
	weights: new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 0.75, 0.5, 0, 0, 0.25, 0.5, 0, 0, 0, 0, 0, 0]),
	morphTargets: [{ positionDeltas: new Float32Array([0.5, 0, 0, 0, 0, 0, 0, -0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) }, { positionDeltas: new Float32Array([0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.75, 0, 0, 0]) }],
};
const jointMatrixArray = new Float32Array([1, 0.5, 0, 0, 0.75, 1, 0, 0, 0, 0.25, 2, 0, 3, 0, 0, 1, 0.5, 0, 0, 0, 0, 3, 1, 0, 0, 0, 1, 0, 0, -2, 1, 1]);
const jointBounds = readJointBounds(synthetic);
check(jointBounds.weightError === 1 && jointBounds.values.length === 10, `가중치 합의 어긋남 ${jointBounds.weightError}, 관절 ${jointBounds.values.length / 5}`);
const morphReach = readMorphReach(synthetic.morphTargets, 6);
check(Math.abs(morphReach - 0.75) < 1e-12, `모프가 옮기는 가장 긴 길이 ${morphReach}`);
for (const morphWeights of [[0, 0], [1, 1], [-1, 0.5], [2, -2]]) {
	const mesh = createMesh(morphWeights);
	writePoseBounds(mesh, jointBounds, jointMatrixArray, morphReach);
	const reach = readReach(skinPositions(synthetic, jointMatrixArray, morphWeights), mesh.boundingCenter);
	check(reach <= mesh.boundingRadius, `모프 가중치 ${morphWeights}: ${reach} 이 ${mesh.boundingRadius} 안`);
	console.log(`모프 가중치 ${morphWeights}: 가운데 ${mesh.boundingCenter.map((value) => value.toFixed(6))}, 반지름 ${mesh.boundingRadius.toFixed(6)}, 가장 먼 꼭짓점 ${reach.toFixed(6)}`);
}
finish("skinnedmodelbounds");
