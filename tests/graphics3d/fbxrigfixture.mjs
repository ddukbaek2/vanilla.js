//==============================================================================
// 시험용 이진 FBX 둘째. (블렌드 셰이프, node 에서만, 파일로 두지 않고 그때 짓는다)
// - 러스트 판은 같은 바이트를 tests/assets/fbxrig 에 둔다. (node tests/graphics3d/buildfbxrig.mjs <폴더> 로 짓는다)
//==============================================================================
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { FBX_SECOND, createConnectionsNode, createNode, createPropertyRecord, createVectorRecord, encodeFbx, writeArray, writeDouble, writeInteger, writeLong, writeText } from "./fbxfixture.mjs";

const createObject = (type, id, name, className, subType, children) => createNode(type, [writeLong(id), writeText(`${name}\u0000\u0001${className}`), writeText(subType)], children);
const createProperties = (recordList) => createNode("Properties70", [], recordList);
const createSettings = () => createNode("GlobalSettings", [], [createProperties([
	...[["UpAxis", 1], ["UpAxisSign", 1], ["FrontAxis", 2], ["FrontAxisSign", 1], ["CoordAxis", 0], ["CoordAxisSign", 1]].map(([name, value]) => createPropertyRecord(name, "int", [writeInteger(value)])),
	createPropertyRecord("UnitScaleFactor", "double", [writeDouble(100)]),
])]);

//==============================================================================
// 스택, 레이어, 커브 짓기. (curveSetList 는 [커브노드의 이름, 받는 id, 받는 프로퍼티, { 축 이름: [[초, 값], ...] }])
//==============================================================================
function addStack(objectList, connectionList, stackId, name, curveSetList) {
	objectList.push(createObject("AnimationStack", stackId, name, "AnimStack", "", []), createObject("AnimationLayer", stackId + 1, "Base", "AnimLayer", "", []));
	connectionList.push(["OO", stackId + 1, stackId]);
	curveSetList.forEach(([curveNodeName, targetId, propertyName, curveByAxis], setIndex) => {
		const curveNodeId = stackId + 10 + setIndex * 10;
		objectList.push(createObject("AnimationCurveNode", curveNodeId, curveNodeName, "AnimCurveNode", "", []));
		connectionList.push(["OO", curveNodeId, stackId + 1], ["OP", curveNodeId, targetId, propertyName]);
		Object.entries(curveByAxis).forEach(([axisName, keyList], axisIndex) => {
			const keyTimes = new BigInt64Array(keyList.map(([seconds]) => BigInt(Math.round(seconds * 1000)) * FBX_SECOND / 1000n));
			objectList.push(createObject("AnimationCurve", curveNodeId + 1 + axisIndex, "", "AnimCurve", "", [
				createNode("KeyTime", [writeArray("l", keyTimes)]),
				createNode("KeyValueFloat", [writeArray("f", new Float32Array(keyList.map(([, value]) => value)))]),
			]));
			connectionList.push(["OP", curveNodeId + 1 + axisIndex, curveNodeId, `d|${axisName}`]);
		});
	});
}

// 셰이프마다 건드리는 제어점과 델타. (제어점은 0 ~ 5, 네모 [0, 1, 2, 3] 과 세모 [1, 4, 5])
export const SHAPE_LIST = [
	{ name: "SmileShape", indices: [1, 2, 4], positions: [0.1, 0.2, 0.3, -0.1, 0.25, 0.5, 0, 0.5, 0], normals: [0, 0.5, -0.5, 0.25, 0, 0, 0, 0, 1] },
	{ name: "BlinkHalf", indices: [0], positions: [9, 9, 9], normals: [9, 9, 9] },
	{ name: "BlinkFull", indices: [3, 0], positions: [0, -0.5, 0, 0.125, 0, 0.25], normals: null },
	{ name: "Frown", indices: [5], positions: [0.5, 0.5, 0.5], normals: [0, 1, 0] },
];

/**
 * 블렌드 셰이프 FBX. (채널: Smile 25 %, Blink 는 사이 셰이프와 FullWeights [100, 200] 과 자식 레코드의 40 %, 이름이 빈 채널, 클립 "Talk" 은 Smile 과 Blink 만)
 * @param { object } [options]
 * @param { boolean } [options.isReversed] - 참이면 채널의 차례를 뒤집고 "Smile" 을 빼 다른 이름을 넣는다. (이름으로 다시 맞추는 시험용)
 * @returns { Buffer }
 */
export function createMorphFbx({ isReversed = false } = {}) {
	const createShape = (id, shape) => createObject("Geometry", id, shape.name, "Geometry", "Shape", [
		createNode("Indexes", [writeArray("i", new Int32Array(shape.indices))]),
		createNode("Vertices", [writeArray("d", new Float64Array(shape.positions))]),
		...(shape.normals !== null ? [createNode("Normals", [writeArray("d", new Float64Array(shape.normals))])] : []),
	]);
	const createChannel = (id, name, percent, fullWeights, isProperty) => createObject("Deformer", id, name, "SubDeformer", "BlendShapeChannel", [
		...(isProperty ? [createProperties([createPropertyRecord("DeformPercent", "Number", [writeDouble(percent)])])] : [createNode("DeformPercent", [writeDouble(percent)])]),
		createNode("FullWeights", [writeArray("d", new Float64Array(fullWeights))]),
	]);
	const createLayer = (name, mapping, children) => createNode(name, [writeInteger(0)], [createNode("MappingInformationType", [writeText(mapping)]), createNode("ReferenceInformationType", [writeText(mapping === "ByPolygon" ? "IndexToDirect" : "Direct")]), ...children]);
	const channelLinkList = [["OO", 711, 710], ["OO", 712, 710], ["OO", 713, 710]];
	const objectList = [
		createObject("Model", 701, "Face", "Model", "Mesh", [createProperties([createVectorRecord("Lcl Translation", [0, 1, 0])])]),
		createObject("Geometry", 702, "Face", "Geometry", "Mesh", [
			createNode("Vertices", [writeArray("d", new Float64Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 2, 1, 0]))]),
			createNode("PolygonVertexIndex", [writeArray("i", new Int32Array([0, 1, 2, -4, 1, 4, -6]))]),
			createLayer("LayerElementNormal", "ByPolygonVertex", [createNode("Normals", [writeArray("d", new Float64Array(Array(7).fill([0, 0, 1]).flat()))])]),
			createLayer("LayerElementMaterial", "ByPolygon", [createNode("Materials", [writeArray("i", new Int32Array([0, 1]))])]),
		]),
		createObject("Material", 703, "Left", "Material", "", [createProperties([createVectorRecord("DiffuseColor", [0.9, 0.3, 0.2])])]),
		createObject("Material", 704, "Right", "Material", "", [createProperties([createVectorRecord("DiffuseColor", [0.2, 0.4, 0.9])])]),
		createObject("Deformer", 710, "Face", "Deformer", "BlendShape", []),
		createChannel(711, isReversed ? "Wink" : "Smile", 25, [100], true),
		createChannel(712, "Blink", 40, [100, 200], false),
		createChannel(713, "", 0, [100], true),
		...SHAPE_LIST.map((shape, index) => createShape(721 + index, shape)),
	];
	const connectionList = [["OO", 701, 0], ["OO", 702, 701], ["OO", 703, 701], ["OO", 704, 701], ["OO", 710, 702], ...(isReversed ? channelLinkList.reverse() : channelLinkList), ["OO", 721, 711], ["OO", 722, 712], ["OO", 723, 712], ["OO", 724, 713]];
	addStack(objectList, connectionList, 800, "Talk", [
		["DeformPercent", 711, "DeformPercent", { DeformPercent: [[0, 0], [1, 100]] }],
		["DeformPercent", 712, "DeformPercent", { DeformPercent: [[0.5, 200], [1, 0]] }],
	]);
	return encodeFbx([createSettings(), createNode("Objects", [], objectList), createConnectionsNode(connectionList)]);
}

//==============================================================================
// 파일로 쓸 FBX. (이름 → 바이트)
//==============================================================================
export function createRigTable() {
	return {
		"morph.fbx": createMorphFbx(),
		"morphreversed.fbx": createMorphFbx({ isReversed: true }),
	};
}

//==============================================================================
// 원본 엔진이 낸 값. (러스트 판이 견준다)
//==============================================================================
export async function createRigReference() {
	const sceneData = await new FbxLoader().parse(new Uint8Array(createMorphFbx()).buffer);
	// 스킨이 없는 메시라 표의 모프만 담는다.
	const { morphTargets } = sceneData.geometryById.values().next().value;
	return {
		morph: {
			targets: morphTargets.map(({ name, weight, positionDeltas, normalDeltas }) => ({ name, weight, positionDeltas: Array.from(positionDeltas), normalDeltas: normalDeltas !== null ? Array.from(normalDeltas) : null })),
			channels: sceneData.animationList[0].channels.map(({ nodeIndex, path, times, values }) => ({ nodeIndex, path, times: Array.from(times), values: Array.from(values) })),
		},
	};
}
