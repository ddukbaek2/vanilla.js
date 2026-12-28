//==============================================================================
// 시험용 이진 FBX 둘째. (블렌드 셰이프와 노드의 회전 자리, node 에서만, 파일로 두지 않고 그때 짓는다)
// - 러스트 판은 같은 바이트를 tests/assets/fbxrig 에 둔다. (node tests/graphics3d/buildfbxrig.mjs <폴더> 로 짓는다)
//==============================================================================
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { FBX_SECOND, createConnectionsNode, createNode, createPropertyRecord, createVectorRecord, encodeFbx, writeArray, writeDouble, writeInteger, writeLong, writeText } from "./fbxfixture.mjs";

const createObject = (type, id, name, className, subType, children) => createNode(type, [writeLong(id), writeText(`${name}\u0000\u0001${className}`), writeText(subType)], children);
const createProperties = (recordList) => createNode("Properties70", [], recordList);
const createSettings = (coordSign = 1) => createNode("GlobalSettings", [], [createProperties([
	...[["UpAxis", 1], ["UpAxisSign", 1], ["FrontAxis", 2], ["FrontAxisSign", 1], ["CoordAxis", 0], ["CoordAxisSign", coordSign]].map(([name, value]) => createPropertyRecord(name, "int", [writeInteger(value)])),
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
// 회전 자리의 노드. (각은 도, tracks 는 클립 "Turn" 의 키 [초, [x, y, z]])
// - Order0 ~ 5: 회전 차례 여섯에 앞뒤 회전. Moving: 모두 든 노드가 돌고 커진다. Hand 와 Rim: 그 자식. (Rim 도 회전 자리가 있다)
// - Held: 클립이 멈춘 자세와 다른 회전으로 붙잡는다. Still: 회전 없이 옮기고 커진다. Shifted: 옮김만 있다. Gimbal: Y 가 90 도. Plain: 모두 기본값.
//==============================================================================
const PIVOT_VALUES = { rotationOffset: [0.1, -0.2, 0.3], rotationPivot: [0.5, 0.25, -0.4], scalingOffset: [-0.05, 0.1, 0.2], scalingPivot: [0.3, -0.6, 0.1] };
const createTracks = (seed) => ({
	translation: [[0, [seed, 1, 0]], [0.5, [seed, 2, 0.5]], [1, [seed + 1, 0, -0.5]]],
	rotation: [[0, [10, 20, 30]], [0.5, [50, -40, 70]], [1, [80, 10, -20]]],
	scale: [[0, [1, 1, 1]], [0.5, [1.5, 0.5, 2]], [1, [2, 2, 0.5]]],
});
const createNodeValues = (name, parentName, values) => ({ name, parentName, translation: [1, 2, 3], rotation: [30, 40, 50], scale: [1, 1, 1], preRotation: [0, 0, 0], postRotation: [0, 0, 0], order: 0, rotationOffset: [0, 0, 0], rotationPivot: [0, 0, 0], scalingOffset: [0, 0, 0], scalingPivot: [0, 0, 0], tracks: createTracks(0), ...values });
export const PIVOT_NODE_LIST = [
	...[0, 1, 2, 3, 4, 5].map((order) => createNodeValues(`Order${order}`, null, { order, preRotation: [15, -25, 35], postRotation: [-20, 10, 40], tracks: createTracks(order) })),
	createNodeValues("Moving", null, { ...PIVOT_VALUES, order: 4, preRotation: [90, 0, 0], postRotation: [0, 0, 30], scale: [1.2, 0.8, 1], tracks: createTracks(2) }),
	createNodeValues("Hand", "Moving", { tracks: createTracks(-1) }),
	createNodeValues("Rim", "Moving", { ...PIVOT_VALUES, tracks: createTracks(1) }),
	createNodeValues("Held", "Hand", { ...PIVOT_VALUES, order: 3, tracks: { ...createTracks(3), rotation: [[0, [-60, 25, 5]], [1, [-60, 25, 5]]] } }),
	createNodeValues("Still", "Rim", { ...PIVOT_VALUES, preRotation: [0, 45, 0], scale: [2, 1, 0.5], tracks: { ...createTracks(4), rotation: [[0, [30, 40, 50]]] } }),
	createNodeValues("Shifted", null, { rotationOffset: [1, 2, 3] }),
	createNodeValues("Gimbal", null, { order: 1, rotation: [20, 0, 90], tracks: { ...createTracks(0), rotation: [[0, [20, 0, 90]], [0.5, [0, 90, 0]], [1, [35, 90, -90]]] } }),
	// 마지막 키가 1.5 초라 1 초의 자세가 처음으로 되감기지 않는다.
	createNodeValues("Plain", null, { tracks: { ...createTracks(5), translation: [...createTracks(5).translation, [1.5, [0, 0, 0]]] } }),
];

/**
 * 회전 자리 FBX. (클립 "Turn" 은 모든 노드의 이동, 회전, 크기. "Slide" 는 이동만이나 크기만)
 * @param { object } [options]
 * @param { boolean } [options.hasPivots] - 거짓이면 이름과 클립만 같고 회전 자리(PreRotation 말고)는 없다.
 * @param { boolean } [options.hasAnimation] - 거짓이면 클립이 없다.
 * @returns { Buffer }
 */
export function createPivotFbx({ hasPivots = true, hasAnimation = true } = {}) {
	const idByName = new Map(PIVOT_NODE_LIST.map((node, index) => [node.name, 901 + index]));
	const objectList = PIVOT_NODE_LIST.map((node) => createObject("Model", idByName.get(node.name), node.name, "Model", "LimbNode", [createProperties([
		...[["Lcl Translation", node.translation], ["Lcl Rotation", node.rotation], ["Lcl Scaling", node.scale], ["PreRotation", node.preRotation]].map(([name, vector]) => createVectorRecord(name, vector)),
		...(hasPivots ? [createPropertyRecord("RotationOrder", "enum", [writeInteger(node.order)]), ...[["PostRotation", node.postRotation], ["RotationOffset", node.rotationOffset], ["RotationPivot", node.rotationPivot], ["ScalingOffset", node.scalingOffset], ["ScalingPivot", node.scalingPivot]].map(([name, vector]) => createVectorRecord(name, vector))] : []),
	])]));
	const connectionList = PIVOT_NODE_LIST.map((node) => ["OO", idByName.get(node.name), node.parentName !== null ? idByName.get(node.parentName) : 0]);
	if (hasAnimation) {
		const createCurveSet = (node, trackName) => [trackName[0].toUpperCase(), idByName.get(node.name), { translation: "Lcl Translation", rotation: "Lcl Rotation", scale: "Lcl Scaling" }[trackName], Object.fromEntries(["X", "Y", "Z"].map((axisName, axis) => [axisName, node.tracks[trackName].map(([seconds, vector]) => [seconds, vector[axis]])]))];
		addStack(objectList, connectionList, 10000, "Turn", PIVOT_NODE_LIST.flatMap((node) => ["translation", "rotation", "scale"].map((trackName) => createCurveSet(node, trackName))));
		addStack(objectList, connectionList, 20000, "Slide", SLIDE_TRACK_LIST.map(([name, trackName]) => createCurveSet(PIVOT_NODE_LIST.find((node) => node.name === name), trackName)));
	}
	return encodeFbx([createSettings(), createNode("Objects", [], objectList), createConnectionsNode(connectionList)]);
}
const SLIDE_TRACK_LIST = [["Moving", "translation"], ["Rim", "scale"], ["Held", "translation"], ["Still", "scale"], ["Plain", "translation"], ["Order3", "scale"]];

//==============================================================================
// 노드의 월드 행렬을 명세의 식 그대로. (엔진의 코드를 쓰지 않는다, 열 우선, 키의 시각에서만)
//==============================================================================
/**
 * @param { object } [options]
 * @param { "Turn" | "Slide" | null } [options.clipName] - 클립. (null 이면 멈춘 자세)
 * @param { number } [options.time] - 키의 시각.
 * @param { boolean } [options.hasPivots] - createPivotFbx 와 같다.
 * @returns { Map<string, number[]> } 노드 이름 → 행렬.
 */
export function composePivotMatrices({ clipName = null, time = 0, hasPivots = true } = {}) {
	const multiply = (left, right) => Array.from({ length: 16 }, (value, index) => [0, 1, 2, 3].reduce((sum, inner) => sum + left[inner * 4 + index % 4] * right[Math.floor(index / 4) * 4 + inner], 0));
	const move = (vector, sign = 1) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...vector.map((value) => value * sign), 1];
	const turnAxis = (axis, degrees) => {
		const [cosine, sine] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
		const matrix = move([0, 0, 0]);
		const [first, second] = [(axis + 1) % 3, (axis + 2) % 3];
		matrix[first * 5] = matrix[second * 5] = cosine;
		matrix[first * 4 + second] = sine;
		matrix[second * 4 + first] = -sine;
		return matrix;
	};
	const turn = (degrees, orderText) => [...orderText].reduce((matrix, axisName) => multiply(turnAxis("XYZ".indexOf(axisName), degrees["XYZ".indexOf(axisName)]), matrix), move([0, 0, 0]));
	const transpose = (matrix) => matrix.map((value, index) => matrix[index % 4 * 4 + Math.floor(index / 4)]);
	const matrixByName = new Map();
	for (const node of PIVOT_NODE_LIST) {
		const read = (trackName) => {
			const isAnimated = clipName === "Turn" || (clipName === "Slide" && SLIDE_TRACK_LIST.some(([name, slideName]) => name === node.name && slideName === trackName));
			return isAnimated ? node.tracks[trackName].findLast(([seconds]) => seconds <= time)[1] : node[trackName];
		};
		const readPivot = (name) => hasPivots ? node[name] : [0, 0, 0];
		const [scaleX, scaleY, scaleZ] = read("scale");
		const local = [
			move(read("translation")), move(readPivot("rotationOffset")), move(readPivot("rotationPivot")),
			turn(node.preRotation, "XYZ"), turn(read("rotation"), ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"][hasPivots ? node.order : 0]), transpose(turn(readPivot("postRotation"), "XYZ")),
			move(readPivot("rotationPivot"), -1), move(readPivot("scalingOffset")), move(readPivot("scalingPivot")), [scaleX, 0, 0, 0, 0, scaleY, 0, 0, 0, 0, scaleZ, 0, 0, 0, 0, 1], move(readPivot("scalingPivot"), -1),
		].reduce(multiply);
		matrixByName.set(node.name, node.parentName !== null ? multiply(matrixByName.get(node.parentName), local) : local);
	}
	return matrixByName;
}

//==============================================================================
// 엔진이 낸 월드 행렬. (clipSource 를 주면 그 파일의 클립을 이름으로 붙여 튼다, 보조 노드는 뺀다)
//==============================================================================
export async function readPivotMatrices(modelBytes, { clipSource = null, clipName = null, time = 0 } = {}) {
	const toArrayBuffer = (bytes) => new Uint8Array(bytes).buffer;
	const skinnedModel = SkinnedModel.createWithoutShaderProgram();
	skinnedModel.interpretFbxContent(await new FbxLoader().parse(toArrayBuffer(modelBytes)));
	if (clipSource !== null) {
		await skinnedModel.addAnimationsFromFbxBytes(toArrayBuffer(clipSource), "Other");
	}
	if (clipName !== null) {
		skinnedModel.playAnimation(clipSource !== null ? `Other/${clipName}` : clipName, 0);
		skinnedModel.setAnimationTime(time);
	}
	skinnedModel.update(0);
	return new Map(skinnedModel.getNodeList().filter((node) => PIVOT_NODE_LIST.some(({ name }) => name === node.name)).map((node) => [node.name, Array.from(node.worldMatrix.getElements())]));
}

//==============================================================================
// 되는 만큼만 읽는 것을 모은 FBX. (왼손 좌표, 사이 셰이프, 처음 보는 디포머, 97 개의 타깃, 구면 회전 차례, 부모의 크기를 달리 물려받는 노드)
//==============================================================================
export function createWarningFbx() {
	const createModel = (id, name, inheritType, recordList) => createObject("Model", id, name, "Model", id === 701 ? "Mesh" : "Null", [createProperties([createPropertyRecord("InheritType", "enum", [writeInteger(inheritType)]), ...recordList])]);
	const rotationRecord = createVectorRecord("Lcl Rotation", [0, 30, 0]);
	const objectList = [
		createModel(701, "Stretched", 1, [createVectorRecord("Lcl Scaling", [2, 1, 1])]),
		createModel(702, "Turned", 1, [rotationRecord]),
		createModel(703, "Unscaled", 2, []),
		createModel(704, "Sheared", 0, [rotationRecord]),
		createModel(705, "Aligned", 0, []),
		createModel(706, "Ball", 2, [createPropertyRecord("RotationOrder", "enum", [writeInteger(6)])]),
		createObject("Geometry", 710, "Face", "Geometry", "Mesh", [
			createNode("Vertices", [writeArray("d", new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))]),
			createNode("PolygonVertexIndex", [writeArray("i", new Int32Array([0, 1, -3]))]),
		]),
		createObject("Deformer", 711, "Wave", "Deformer", "VertexCacheDeformer", []),
		createObject("Deformer", 712, "Face", "Deformer", "BlendShape", []),
		createObject("Geometry", 713, "Half", "Geometry", "Shape", [createNode("Indexes", [writeArray("i", new Int32Array([0]))]), createNode("Vertices", [writeArray("d", new Float64Array([0, 0, 1]))])]),
	];
	const connectionList = [["OO", 701, 0], ["OO", 702, 701], ["OO", 703, 701], ["OO", 704, 701], ["OO", 705, 701], ["OO", 706, 0], ["OO", 710, 701], ["OO", 711, 710], ["OO", 712, 710]];
	for (let index = 0; index < 97; ++index) {
		objectList.push(createObject("Deformer", 1000 + index, `Shape${index}`, "SubDeformer", "BlendShapeChannel", []));
		connectionList.push(["OO", 1000 + index, 712], ["OO", 713, 1000 + index], ...(index < 7 ? [["OO", 713, 1000 + index]] : []));
	}
	return encodeFbx([createSettings(-1), createNode("Objects", [], objectList), createConnectionsNode(connectionList)]);
}

// createWarningFbx 의 알림. (두 엔진이 같다)
export const WARNING_LIST = [
	{ code: "leftHandedAxes", nameList: [], pathList: [], text: "왼손 좌표로 저장한 파일이다. 오른손 좌표로 읽어 좌우가 뒤집힌다" },
	{ code: "inBetweenShape", nameList: ["Shape0", "Shape1", "Shape2", "Shape3", "Shape4", "Shape5", "Shape6"], pathList: [], text: '블렌드 셰이프 "Shape0", "Shape1", "Shape2", "Shape3", "Shape4" (모두 7 개) 의 사이 셰이프는 읽지 않는다. (마지막 셰이프만 쓴다)' },
	{ code: "unknownDeformer", nameList: ["Wave (VertexCacheDeformer)"], pathList: [], text: '디포머 "Wave (VertexCacheDeformer)" 은(는) 읽지 않는 종류다' },
	{ code: "tooManyShapes", nameList: ["Stretched"], pathList: [], text: '노드 "Stretched" 의 블렌드 셰이프는 앞의 96 개만 그린다' },
	{ code: "sphericRotation", nameList: ["Ball"], pathList: [], text: '노드 "Ball" 의 회전 차례 SphericXYZ 는 읽지 않는다. (XYZ 로 읽는다)' },
	{ code: "inheritType", nameList: ["Unscaled", "Sheared"], pathList: [], text: '노드 "Unscaled", "Sheared" 의 InheritType 은 읽지 않는다. (부모의 크기를 부모의 축으로 그대로 물려받는다)' },
];

//==============================================================================
// 파일로 쓸 FBX. (이름 → 바이트)
//==============================================================================
export function createRigTable() {
	return {
		"morph.fbx": createMorphFbx(),
		"morphreversed.fbx": createMorphFbx({ isReversed: true }),
		"pivot.fbx": createPivotFbx(),
		"warning.fbx": createWarningFbx(),
		"pivotrest.fbx": createPivotFbx({ hasAnimation: false }),
		"pivotless.fbx": createPivotFbx({ hasPivots: false }),
	};
}

//==============================================================================
// 원본 엔진이 낸 값. (러스트 판이 견준다)
//==============================================================================
export async function createRigReference() {
	const sceneData = await new FbxLoader().parse(new Uint8Array(createMorphFbx()).buffer);
	// 스킨이 없는 메시라 표의 모프만 담는다.
	const { morphTargets } = sceneData.geometryById.values().next().value;
	const table = createRigTable();
	const poses = [];
	const addPose = async (model, clip, clipName, time) => {
		const matrixByName = await readPivotMatrices(table[model], { clipSource: clip !== null ? table[clip] : null, clipName, time });
		poses.push({ model, clip, clipName, time, matrices: Object.fromEntries(matrixByName) });
	};
	await addPose("pivotrest.fbx", null, null, 0);
	for (const time of [0, 0.2, 0.5, 0.77, 1]) {
		await addPose("pivot.fbx", null, "Turn", time);
		await addPose("pivot.fbx", null, "Slide", time);
		for (const [model, clip] of [["pivot.fbx", "pivot.fbx"], ["pivotless.fbx", "pivot.fbx"], ["pivot.fbx", "pivotless.fbx"]]) {
			await addPose(model, clip, "Turn", time);
		}
	}
	return {
		warnings: WARNING_LIST,
		poses,
		morph: {
			targets: morphTargets.map(({ name, weight, positionDeltas, normalDeltas }) => ({ name, weight, positionDeltas: Array.from(positionDeltas), normalDeltas: normalDeltas !== null ? Array.from(normalDeltas) : null })),
			channels: sceneData.animationList[0].channels.map(({ nodeIndex, path, times, values }) => ({ nodeIndex, path, times: Array.from(times), values: Array.from(values) })),
		},
	};
}
