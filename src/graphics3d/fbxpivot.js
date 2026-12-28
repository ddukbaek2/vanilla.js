//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Quaternion } from "../base/quaternion.js";
import { readNumberProperty, readVectorProperty } from "./fbxproperty.js";


//==============================================================================
// FBX 노드의 회전 자리를 이동, 회전, 크기로 풀기. (안쪽용, FbxLoader 와 SkinnedModel 이 부른다, GL 없음, 러스트 판 src/graphics3d/fbxpivot.rs 와 같은 차례)
// - 노드의 행렬 = T * Roff * Rp * Rpre * R * Rpost^-1 * Rp^-1 * Soff * Sp * S * Sp^-1. (R 은 RotationOrder 의 차례, Rpre 와 Rpost 는 늘 X, Y, Z 차례)
// - 묶으면 바깥 [이동 T + Roff + Rp, 회전 Rpre * R * Rpost^-1] 곱하기 안쪽 [이동 Soff + Sp - Rp - S x Sp, 크기 S] 다. 어느 크기에서도 이 둘로 다 담긴다.
// - 한 노드로 담기: 멈춘 자세는 이동 = 바깥 이동 + 회전 * 안쪽 이동 하나로 담긴다. 클립에서 회전이 바뀌지 않으면 클립도 그렇다.
// - 두 노드로 담기: 클립이 회전을 바꾸고 안쪽 이동이 있으면 이동이 호를 그려 한 노드의 키로는 담기지 않는다. 그때만 바깥을 맡는 보조 노드(FBX_PIVOT_NODE_NAME)를 부모와 노드 사이에 끼운다.
//   자식, 메시, 뼈대는 모두 본래 노드에 그대로 붙는다. 보조 노드는 목록 끝에 더해 앞의 노드 번호는 그대로다.
// - 모두 기본값인 노드는 건드리지 않는다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 보조 노드의 이름. (노드 이름을 담지 않는다, 이름 부분으로 찾는 setJointRotationOffset 이 두 노드를 함께 돌리지 않게)
export const FBX_PIVOT_NODE_NAME = "$FbxPivot";

// RotationOrder 번호마다 먼저 도는 축부터. (6 의 SphericXYZ 는 X, Y, Z 로 읽는다)
const ROTATION_ORDER_LIST = [[0, 1, 2], [0, 2, 1], [1, 2, 0], [1, 0, 2], [2, 0, 1], [2, 1, 0]];

const DEGREE_TO_RADIAN = System.Math.PI / 180;

// Y 가 90 도라 X 와 Z 가 한 축이 되는 자리로 볼 cos.
const GIMBAL_COSINE = 1e-8;

// 보조 노드가 없는 모형에 붙일 때 이동의 호를 잘게 나누는 간격. (초)
const BAKE_STEP = 1 / 60;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 회전 자리를 노드와 클립에 풀어 넣기. (기본값이 아닌 노드만)
//==============================================================================
/**
 * @param { object } sceneData - FbxLoader 의 중간 표현. (nodeList, rootNodeIndices, animationList 를 고친다)
 * @param { Map<number, object> } objectById - 오브젝트 id → 레코드.
 * @private
 */
export function applyFbxPivots(sceneData, objectById) {
	const nodeCount = sceneData.nodeList.length;
	for (let nodeIndex = 0; nodeIndex < nodeCount; ++nodeIndex) {
		const record = objectById.get(sceneData.nodeList[nodeIndex].id);
		applyRotationOrder(sceneData, nodeIndex, ROTATION_ORDER_LIST[readNumberProperty(record, "RotationOrder", 0)] ?? ROTATION_ORDER_LIST[0], readVectorProperty(record, "PostRotation", [0, 0, 0]));
		const readOffset = (name) => readVectorProperty(record, name, [0, 0, 0]);
		const rotationPivot = readOffset("RotationPivot");
		const scalingPivot = readOffset("ScalingPivot");
		const outerOffset = addVectors(readOffset("RotationOffset"), rotationPivot);
		const innerOffset = addVectors(readOffset("ScalingOffset"), scalingPivot).map((value, axis) => value - rotationPivot[axis]);
		if ([outerOffset, innerOffset, scalingPivot].some((vector) => vector.some((value) => value !== 0))) {
			applyPivotOffsets(sceneData, nodeIndex, outerOffset, (scale) => innerOffset.map((value, axis) => value - scale[axis] * scalingPivot[axis]));
		}
	}
}

//==============================================================================
// 회전 차례와 뒤 회전을 X, Y, Z 차례의 오일러 각으로. (노드의 회전과 클립의 회전 키)
//==============================================================================
function applyRotationOrder(sceneData, nodeIndex, axisOrder, postRotation) {
	if (axisOrder === ROTATION_ORDER_LIST[0] && postRotation.every((value) => value === 0)) {
		return;
	}
	const post = createEulerQuaternion(postRotation, ROTATION_ORDER_LIST[0]);
	const inversePost = Quaternion.create(-post.x, -post.y, -post.z, post.w);
	const convert = (degrees) => readEulerDegrees(createEulerQuaternion(degrees, axisOrder).multiply(inversePost));
	const node = sceneData.nodeList[nodeIndex];
	node.rotationEulerDegrees = convert(node.rotationEulerDegrees);
	for (const channel of listNodeChannels(sceneData.animationList, nodeIndex, "rotation")) {
		channel.values = mapVectors(channel.values, convert);
	}
}

//==============================================================================
// 바깥 이동과 안쪽 이동을 한 노드나 보조 노드로 담기.
//==============================================================================
function applyPivotOffsets(sceneData, nodeIndex, outerOffset, readInnerTranslation) {
	const { nodeList, animationList } = sceneData;
	const node = nodeList[nodeIndex];
	const baseTranslation = addVectors(node.translation, outerOffset);
	const innerTranslation = readInnerTranslation(node.scale);
	const translationChannelList = listNodeChannels(animationList, nodeIndex, "translation");
	const scaleChannelList = listNodeChannels(animationList, nodeIndex, "scale");
	const isInnerMoving = scaleChannelList.some((channel) => mapVectors(channel.values, readInnerTranslation).some((value) => value !== 0));
	for (const channel of translationChannelList) {
		channel.values = mapVectors(channel.values, (translation) => addVectors(translation, outerOffset));
	}
	if (!isInnerMoving && innerTranslation.every((value) => value === 0)) {
		node.translation = baseTranslation;
		return;
	}
	if (listNodeChannels(animationList, nodeIndex, "rotation").some((channel) => channel.values.some((value, index) => value !== channel.values[index % 3]))) {
		insertPivotNode(sceneData, nodeIndex, baseTranslation, innerTranslation, readInnerTranslation);
		return;
	}
	const readRotation = (degrees) => createEulerQuaternion(node.preRotationDegrees, ROTATION_ORDER_LIST[0]).multiply(createEulerQuaternion(degrees, ROTATION_ORDER_LIST[0]));
	for (const animation of animationList) {
		const readLast = (path) => animation.channels.filter((channel) => channel.nodeIndex === nodeIndex && channel.path === path).pop();
		const [translationChannel, rotationChannel, scaleChannel] = [readLast("translation"), readLast("rotation"), readLast("scale")];
		const times = mergeTimes([translationChannel, rotationChannel, scaleChannel]);
		if (times.length === 0) {
			continue;
		}
		const rotation = readRotation(rotationChannel !== undefined ? System.Array.from(rotationChannel.values.subarray(0, 3)) : node.rotationEulerDegrees);
		const values = createVectorValues(times, (time) => addVectors(sampleVector(translationChannel, time, baseTranslation), rotateVector(rotation, readInnerTranslation(sampleVector(scaleChannel, time, node.scale)))));
		animation.channels = animation.channels.filter((channel) => channel.nodeIndex !== nodeIndex || channel.path !== "translation");
		animation.channels.push({ nodeIndex: nodeIndex, path: "translation", times: times, values: values });
	}
	node.translation = addVectors(baseTranslation, rotateVector(readRotation(node.rotationEulerDegrees), innerTranslation));
}

//==============================================================================
// 바깥의 이동과 회전을 맡는 보조 노드 끼우기.
//==============================================================================
function insertPivotNode(sceneData, nodeIndex, baseTranslation, innerTranslation, readInnerTranslation) {
	const { nodeList, nodeIdToIndex, rootNodeIndices, animationList } = sceneData;
	const node = nodeList[nodeIndex];
	const pivotIndex = nodeList.length;
	let pivotId = -1;
	while (nodeIdToIndex.has(pivotId)) {
		pivotId -= 1;
	}
	nodeList.push({
		id: pivotId,
		name: FBX_PIVOT_NODE_NAME,
		isBone: false,
		translation: baseTranslation,
		rotationEulerDegrees: node.rotationEulerDegrees,
		preRotationDegrees: node.preRotationDegrees,
		scale: [1, 1, 1],
		geometryId: null,
		skinId: null,
		materialIds: [],
		childIndices: [nodeIndex],
		parentId: node.parentId,
	});
	nodeIdToIndex.set(pivotId, pivotIndex);
	const parentIndex = node.parentId !== null ? nodeIdToIndex.get(node.parentId) : undefined;
	const siblingIndices = parentIndex !== undefined ? nodeList[parentIndex].childIndices : rootNodeIndices;
	siblingIndices.forEach((siblingIndex, index) => {
		if (siblingIndex === nodeIndex) {
			siblingIndices[index] = pivotIndex;
		}
	});
	node.parentId = pivotId;
	node.translation = innerTranslation;
	node.rotationEulerDegrees = [0, 0, 0];
	node.preRotationDegrees = [0, 0, 0];
	for (const animation of animationList) {
		for (const channel of animation.channels.filter((candidate) => candidate.nodeIndex === nodeIndex)) {
			if (channel.path !== "scale") {
				channel.nodeIndex = pivotIndex;
				continue;
			}
			animation.channels.push({ nodeIndex: nodeIndex, path: "translation", times: channel.times, values: mapVectors(channel.values, readInnerTranslation) });
		}
	}
}

//==============================================================================
// 노드 이름 → 번호. (보조 노드는 그 자식의 이름으로 만든 열쇠, 같은 이름이면 뒤의 것)
//==============================================================================
/**
 * @param { Array<{ name: string, childIndices: number[] }> } nodeList - 노드.
 * @returns { Map<string, number> }
 * @private
 */
export function mapFbxNodeNames(nodeList) {
	const nodeIndexByName = new System.Map();
	nodeList.forEach((node, nodeIndex) => {
		const child = node.name === FBX_PIVOT_NODE_NAME ? nodeList[node.childIndices[0]] : undefined;
		nodeIndexByName.set(child !== undefined ? createPivotKey(child.name) : node.name, nodeIndex);
	});
	return nodeIndexByName;
}

//==============================================================================
// 보조 노드의 열쇠.
//==============================================================================
function createPivotKey(name) {
	return `${FBX_PIVOT_NODE_NAME}/${name}`;
}

//==============================================================================
// 클립의 채널마다 다른 모형의 노드 찾기. (이름으로 맞춘다, 없는 노드의 채널은 뺀다)
// - 두 쪽 다 보조 노드가 있으면 그대로 잇는다. 이 파일에만 있으면 한 노드의 이동으로 구워 잇는다(호는 BAKE_STEP 마다 나눈다).
// - 저 모형에만 있으면 이동과 회전은 저쪽 보조 노드가 받고, 이동이 있으면 이미 다 담긴 이동이라 안쪽 이동은 0 으로 둔다.
//==============================================================================
/**
 * @param { object } sceneData - 클립이 든 파일의 중간 표현.
 * @param { object } animation - 클립.
 * @param { Map<string, number> } nodeIndexByName - 저 모형의 mapFbxNodeNames.
 * @returns { Array<{ nodeIndex: number, channel: object }> } 저 모형의 노드 번호와 채널.
 * @private
 */
export function retargetFbxChannels(sceneData, animation, nodeIndexByName) {
	const { nodeList } = sceneData;
	const pivotIndexByNode = new System.Map();
	nodeList.forEach((node, nodeIndex) => {
		if (node.name === FBX_PIVOT_NODE_NAME) {
			pivotIndexByNode.set(node.childIndices[0], nodeIndex);
		}
	});
	let channelList = animation.channels;
	for (const [nodeIndex, pivotIndex] of pivotIndexByNode) {
		if (!nodeIndexByName.has(createPivotKey(nodeList[nodeIndex].name))) {
			channelList = bakePivotTranslation(nodeList, channelList, nodeIndex, pivotIndex);
		}
	}
	const targetList = [];
	for (const channel of channelList) {
		const node = nodeList[channel.nodeIndex];
		if (node === undefined) {
			continue;
		}
		const isPivot = node.name === FBX_PIVOT_NODE_NAME;
		const name = isPivot ? nodeList[node.childIndices[0]].name : node.name;
		const targetIndex = nodeIndexByName.get(name);
		const targetPivotIndex = nodeIndexByName.get(createPivotKey(name));
		if (targetIndex === undefined) {
			continue;
		}
		const isOuter = isPivot || (!pivotIndexByNode.has(channel.nodeIndex) && (channel.path === "translation" || channel.path === "rotation"));
		targetList.push({ nodeIndex: isOuter && targetPivotIndex !== undefined ? targetPivotIndex : targetIndex, channel: channel });
		if (!isPivot && isOuter && targetPivotIndex !== undefined && channel.path === "translation") {
			targetList.push({ nodeIndex: targetIndex, channel: { nodeIndex: channel.nodeIndex, path: "translation", times: new System.Float32Array(1), values: new System.Float32Array(3) } });
		}
	}
	return targetList;
}

//==============================================================================
// 보조 노드와 안쪽 노드의 이동을 보조 노드의 이동 하나로 굽기.
//==============================================================================
function bakePivotTranslation(nodeList, channelList, nodeIndex, pivotIndex) {
	const readLast = (index, path) => channelList.filter((channel) => channel.nodeIndex === index && channel.path === path).pop();
	const [outerChannel, rotationChannel, innerChannel] = [readLast(pivotIndex, "translation"), readLast(pivotIndex, "rotation"), readLast(nodeIndex, "translation")];
	const keyTimes = mergeTimes([outerChannel, rotationChannel, innerChannel]);
	if (keyTimes.length === 0) {
		return channelList;
	}
	const pivotNode = nodeList[pivotIndex];
	const timeList = [];
	keyTimes.forEach((time, index) => {
		const stepCount = index > 0 && rotationChannel !== undefined ? System.Math.max(1, System.Math.ceil((time - keyTimes[index - 1]) / BAKE_STEP - 1e-3)) : 1;
		for (let step = 1; step < stepCount; ++step) {
			timeList.push(keyTimes[index - 1] + (time - keyTimes[index - 1]) * step / stepCount);
		}
		timeList.push(time);
	});
	const times = System.Float32Array.from(timeList);
	const preRotation = createEulerQuaternion(pivotNode.preRotationDegrees, ROTATION_ORDER_LIST[0]);
	const values = createVectorValues(times, (time) => {
		const rotation = preRotation.multiply(sampleRotation(rotationChannel, time, pivotNode.rotationEulerDegrees));
		return addVectors(sampleVector(outerChannel, time, pivotNode.translation), rotateVector(rotation, sampleVector(innerChannel, time, nodeList[nodeIndex].translation)));
	});
	const bakedList = channelList.filter((channel) => channel.path !== "translation" || (channel.nodeIndex !== pivotIndex && channel.nodeIndex !== nodeIndex));
	bakedList.push({ nodeIndex: pivotIndex, path: "translation", times: times, values: values });
	return bakedList;
}

//==============================================================================
// 노드의 채널. (모든 클립에서)
//==============================================================================
function listNodeChannels(animationList, nodeIndex, path) {
	return animationList.flatMap((animation) => animation.channels.filter((channel) => channel.nodeIndex === nodeIndex && channel.path === path));
}

//==============================================================================
// 채널들의 키 시각을 합치기. (없는 채널은 undefined)
//==============================================================================
function mergeTimes(channelList) {
	return System.Float32Array.from(new System.Set(channelList.flatMap((channel) => channel !== undefined ? System.Array.from(channel.times) : []))).sort();
}

//==============================================================================
// 세 칸씩 고친 새 배열.
//==============================================================================
function mapVectors(values, convert) {
	const convertedValues = new System.Float32Array(values.length);
	for (let offset = 0; offset < values.length; offset += 3) {
		convertedValues.set(convert(System.Array.from(values.subarray(offset, offset + 3))), offset);
	}
	return convertedValues;
}

//==============================================================================
// 시각마다 벡터 하나를 담은 배열.
//==============================================================================
function createVectorValues(times, readVector) {
	const values = new System.Float32Array(times.length * 3);
	times.forEach((time, index) => values.set(readVector(time), index * 3));
	return values;
}

//==============================================================================
// 시각이 든 키 둘과 그 사이의 몫. ([앞 키, 뒤 키, 몫])
//==============================================================================
function findKeySpan(times, time) {
	const nextIndex = times.findIndex((keyTime) => keyTime >= time);
	if (nextIndex <= 0) {
		const index = nextIndex === 0 ? 0 : times.length - 1;
		return [index, index, 0];
	}
	return [nextIndex - 1, nextIndex, (time - times[nextIndex - 1]) / (times[nextIndex] - times[nextIndex - 1])];
}

//==============================================================================
// 벡터 채널의 값. (채널이 없으면 처음 값)
//==============================================================================
function sampleVector(channel, time, defaultVector) {
	if (channel === undefined) {
		return defaultVector;
	}
	const [fromIndex, toIndex, factor] = findKeySpan(channel.times, time);
	return [0, 1, 2].map((axis) => channel.values[fromIndex * 3 + axis] + (channel.values[toIndex * 3 + axis] - channel.values[fromIndex * 3 + axis]) * factor);
}

//==============================================================================
// 회전 채널의 값. (SkinnedModel 이 트는 것과 같은 구면 선형, 채널이 없으면 처음 값)
//==============================================================================
function sampleRotation(channel, time, defaultDegrees) {
	if (channel === undefined) {
		return createEulerQuaternion(defaultDegrees, ROTATION_ORDER_LIST[0]);
	}
	const [fromIndex, toIndex, factor] = findKeySpan(channel.times, time);
	const [from, to] = [fromIndex, toIndex].map((index) => createEulerQuaternion(channel.values.subarray(index * 3, index * 3 + 3), ROTATION_ORDER_LIST[0]));
	return Quaternion.slerp(from, to, factor);
}

//==============================================================================
// 오일러 각(도)의 쿼터니언. (axisOrder 는 먼저 도는 축부터)
//==============================================================================
function createEulerQuaternion(degrees, axisOrder) {
	const [first, second, third] = axisOrder.map((axis) => {
		const radians = [0, 0, 0];
		radians[axis] = degrees[axis] * DEGREE_TO_RADIAN;
		return Quaternion.createFromEuler(radians[0], radians[1], radians[2]);
	});
	return third.multiply(second).multiply(first);
}

//==============================================================================
// 쿼터니언의 오일러 각(도). (X, Y, Z 차례)
//==============================================================================
function readEulerDegrees(rotation) {
	const { x, y, z, w } = rotation;
	const [m00, m10, m20] = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
	const cosine = System.Math.sqrt(m00 * m00 + m10 * m10);
	const isGimbal = cosine < GIMBAL_COSINE;
	return [
		isGimbal ? 0 : System.Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y)),
		System.Math.atan2(-m20, cosine),
		isGimbal ? System.Math.atan2(-2 * (x * y - w * z), 1 - 2 * (x * x + z * z)) : System.Math.atan2(m10, m00),
	].map((radian) => radian / DEGREE_TO_RADIAN);
}

//==============================================================================
// 벡터 더하기.
//==============================================================================
function addVectors(left, right) {
	return left.map((value, axis) => value + right[axis]);
}

//==============================================================================
// 쿼터니언으로 벡터 돌리기.
//==============================================================================
function rotateVector(rotation, vector) {
	const rotated = rotation.multiply(Quaternion.create(vector[0], vector[1], vector[2], 0)).multiply(Quaternion.create(-rotation.x, -rotation.y, -rotation.z, rotation.w));
	return [rotated.x, rotated.y, rotated.z];
}
