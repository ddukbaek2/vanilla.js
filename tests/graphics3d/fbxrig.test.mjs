//==============================================================================
// FBX 의 블렌드 셰이프와 노드의 회전 자리 시험. (node tests/graphics3d/fbxrig.test.mjs)
// - 러스트 판 짝: src/graphics3d/fbxblendshape.rs 와 fbxpivot.rs 의 시험. (같은 바이트의 파일과 같은 기대값)
// - GL 없이 SkinnedModel.createWithoutShaderProgram 으로 해석과 update 만 쓴다.
//==============================================================================
import { retargetFbxMorphChannel } from "../../src/graphics3d/fbxblendshape.js";
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { readSceneFbx } from "../../src/graphics3d/scene3dfbx.js";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { check, checkEqual, checkJson, checkNear, finish } from "../testcheck.mjs";
import { createTestFbx } from "./fbxfixture.mjs";
import { PIVOT_NODE_LIST, SHAPE_LIST, WARNING_LIST, composePivotMatrices, createMorphFbx, createPivotFbx, createWarningFbx, readPivotMatrices } from "./fbxrigfixture.mjs";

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

// 회전 자리: 명세의 식을 그대로 곱한 행렬과 같다. (멈춘 자세, 클립의 키, 다른 파일의 클립을 이름으로 붙인 것)
{
	const pivotFbx = createPivotFbx();
	const pivotlessFbx = createPivotFbx({ hasPivots: false });
	const checkMatrices = (matrixByName, expectedByName, tolerance, label) => {
		checkEqual(matrixByName.size, PIVOT_NODE_LIST.length, label + " 노드 수");
		expectedByName.forEach((expected, name) => checkNear(matrixByName.get(name), expected, tolerance, `${label} ${name}`));
	};
	checkMatrices(await readPivotMatrices(createPivotFbx({ hasAnimation: false })), composePivotMatrices(), 2e-5, "멈춘 자세");
	for (const time of [0, 0.5, 1]) {
		checkMatrices(await readPivotMatrices(pivotFbx, { clipName: "Turn", time }), composePivotMatrices({ clipName: "Turn", time }), 5e-5, `Turn ${time}`);
		checkMatrices(await readPivotMatrices(pivotFbx, { clipName: "Slide", time }), composePivotMatrices({ clipName: "Slide", time }), 5e-5, `Slide ${time}`);
		checkMatrices(await readPivotMatrices(pivotFbx, { clipSource: pivotFbx, clipName: "Turn", time }), composePivotMatrices({ clipName: "Turn", time }), 5e-5, `같은 뼈대에 붙인 Turn ${time}`);
		checkMatrices(await readPivotMatrices(pivotlessFbx, { clipSource: pivotFbx, clipName: "Turn", time }), composePivotMatrices({ clipName: "Turn", time }), 5e-5, `회전 자리가 없는 뼈대에 붙인 Turn ${time}`);
		checkMatrices(await readPivotMatrices(pivotFbx, { clipSource: pivotlessFbx, clipName: "Turn", time }), composePivotMatrices({ clipName: "Turn", time, hasPivots: false }), 5e-5, `회전 자리가 없는 파일의 Turn ${time}`);
	}
	// 키 사이에서도 구운 이동이 호를 따른다.
	checkMatrices(await readPivotMatrices(pivotlessFbx, { clipSource: pivotFbx, clipName: "Turn", time: 0.309 }), await readPivotMatrices(pivotFbx, { clipName: "Turn", time: 0.309 }), 3e-3, "키 사이");
	// 회전이 바뀌는 자리만 보조 노드를 끼운다. (멈춘 파일에는 없다, 앞의 노드 번호는 그대로)
	const readNames = async (bytes) => (await new FbxLoader().parse(toArrayBuffer(bytes))).nodeList.map((node) => node.name);
	const nameList = PIVOT_NODE_LIST.map((node) => node.name);
	checkJson(await readNames(pivotFbx), [...nameList, "$FbxPivot", "$FbxPivot"], "보조 노드");
	checkJson(await readNames(createPivotFbx({ hasAnimation: false })), nameList, "멈춘 파일의 노드");
	checkJson(await readNames(pivotlessFbx), nameList, "회전 자리가 없는 파일의 노드");
}

// 되는 만큼만 읽은 것의 알림. (다 읽은 파일에는 없다)
{
	const readWarnings = async (bytes) => (await readSceneFbx(toArrayBuffer(bytes), "model.fbx")).warningList;
	checkJson(await readWarnings(createWarningFbx()), WARNING_LIST, "알림");
	checkJson(await readWarnings(createMorphFbx()), [{ code: "inBetweenShape", nameList: ["Blink"], pathList: [], text: '블렌드 셰이프 "Blink" 의 사이 셰이프는 읽지 않는다. (마지막 셰이프만 쓴다)' }], "사이 셰이프의 알림");
}

// 노멀과 UV 의 폴리곤마다 하나(ByPolygon)를 폴리곤의 순번으로 읽고, 노멀이 없는 파일은 면의 노멀을 채운다.
{
	const createRecord = (name, values, children = []) => ({ name, properties: values.map((value) => ({ value })), children });
	const createLayer = (name, dataName, values) => createRecord(name, [0], [createRecord("MappingInformationType", ["ByPolygon"]), createRecord("ReferenceInformationType", ["Direct"]), createRecord(dataName, [new Float64Array(values)])]);
	const readGeometry = (layerList) => new FbxLoader().interpretSingleGeometry(createRecord("Geometry", [1, "", "Mesh"], [
		createRecord("Vertices", [new Float64Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, -1])]),
		createRecord("PolygonVertexIndex", [new Int32Array([0, 1, 2, -4, 1, 4, -3])]),
		...layerList,
	]));
	const flatNormals = [...Array(6).fill([0, 0, 1]), ...Array(3).fill([1, 0, 0])].flat();
	const mapped = readGeometry([createLayer("LayerElementNormal", "Normals", [0, 0, 1, 1, 0, 0]), createLayer("LayerElementUV", "UV", [0.25, 0.5, 0.75, 1])]);
	checkJson(Array.from(mapped.normals), flatNormals, "폴리곤마다의 노멀");
	checkJson(Array.from(mapped.textureCoordinates), [...Array(6).fill([0.25, 0.5]), ...Array(3).fill([0.75, 1])].flat(), "폴리곤마다의 UV");
	checkJson(Array.from(readGeometry([]).normals), flatNormals, "노멀이 없는 파일");
}

// 커브가 없는 축은 멈춘 값에 머문다. (커브노드가 적은 d|X 의 값이 먼저, 없으면 노드의 값, 0 으로 떨어지지 않는다)
{
	const createRecord = (name, values, children = []) => ({ name, properties: values.map((value) => ({ value })), children });
	const loader = new FbxLoader();
	const curveById = new Map([[1, { keyTimes: [0, 1], keyValues: [1, 3] }]]);
	const node = { translation: [1, 2, 3], rotationEulerDegrees: [10, 20, 30], scale: [2, 2, 2] };
	const readValues = (targetProperty, defaultByChannel) => Array.from(loader.buildAnimationChannel({ targetNodeId: 5, targetProperty, curveByChannel: { Y: 1 }, defaultByChannel }, curveById, new Map([[5, 0]]), [node]).channel.values);
	checkJson(readValues("Lcl Translation", {}), [1, 1, 3, 1, 3, 3], "이동의 멈춘 축");
	checkJson(readValues("Lcl Rotation", {}), [10, 1, 30, 10, 3, 30], "회전의 멈춘 축");
	checkJson(readValues("Lcl Scaling", {}), [2, 1, 2, 2, 3, 2], "크기의 멈춘 축");
	const defaultByChannel = loader.readCurveNodeDefaults(createRecord("AnimationCurveNode", [402], [createRecord("Properties70", [], [createRecord("P", ["d|X", "Number", "", "A", 7.5])])]));
	checkJson(defaultByChannel, { X: 7.5 }, "커브노드가 적은 값");
	checkJson(readValues("Lcl Translation", defaultByChannel), [7.5, 1, 3, 7.5, 3, 3], "커브노드의 값이 먼저");
}

finish("FBX 블렌드 셰이프와 회전 자리");
