//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { readChildArray, readFbxObjectName, readNumberProperty } from "./fbxproperty.js";


//==============================================================================
// FBX 의 블렌드 셰이프를 모프 타깃으로. (안쪽용, FbxLoader 와 SkinnedModel 이 부른다, GL 없음, 러스트 판 src/graphics3d/fbxblendshape.rs 와 같은 차례)
// - 이어진 꼴: Geometry(Shape) → Deformer(BlendShapeChannel) → Deformer(BlendShape) → Geometry(Mesh). 채널 하나가 타깃 하나이고 이름은 채널의 이름이다.
// - 셰이프의 Vertices 와 Normals 는 Indexes 가 가리키는 제어점의 델타다. 폴리곤 정점(코너)마다 제어점 번호로 되돌려 잇는다.
// - 가중치 = DeformPercent / FullWeights 의 마지막 값(없으면 100). 채널에 셰이프가 여럿이면(사이 셰이프) 마지막 것만 쓴다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DEFAULT_FULL_WEIGHT = 100;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 셰이프를 지오메트리의 모프 타깃으로 붙이기. (셰이프가 없는 지오메트리는 그대로다)
//==============================================================================
/**
 * @param { object } objectsNode - Objects 레코드.
 * @param { object[] } objectConnectionList - 오브젝트끼리의 커넥션.
 * @param { Map<number, object> } geometryById - 지오메트리. (셰이프가 붙은 것에 morphTargets [{ name, positionDeltas, normalDeltas, weight }] 를 더한다)
 * @param { object[] } nodeList - 노드.
 * @returns { { meshList: Array<{ nodeIndices: number[], weights: number[] }>, channelById: Map<number, { meshIndex: number, targetIndex: number, fullWeight: number }> } } 가중치 클립을 지을 때 읽는 표. (채널 id → 메시와 타깃의 자리)
 * @private
 */
export function attachFbxBlendShapes(objectsNode, objectConnectionList, geometryById, nodeList) {
	const morphTable = { meshList: [], channelById: new System.Map() };
	const shapeById = new System.Map();
	const channelRecordById = new System.Map();
	const blendShapeIdSet = new System.Set();
	for (const record of objectsNode.children) {
		const subType = record.properties.length > 2 ? record.properties[2].value : "";
		if (record.name === "Geometry" && subType === "Shape") {
			shapeById.set(record.properties[0].value, record);
		}
		else if (record.name === "Deformer" && subType === "BlendShapeChannel") {
			channelRecordById.set(record.properties[0].value, record);
		}
		else if (record.name === "Deformer" && subType === "BlendShape") {
			blendShapeIdSet.add(record.properties[0].value);
		}
	}
	if (channelRecordById.size === 0) {
		return morphTable;
	}
	// 받는 쪽의 id → 거기 이어진 것들의 id. (커넥션 차례)
	const sourceIdsByTarget = new System.Map();
	for (const { sourceId, destinationId } of objectConnectionList) {
		const isBlendShapeLink = (shapeById.has(sourceId) && channelRecordById.has(destinationId)) || (channelRecordById.has(sourceId) && blendShapeIdSet.has(destinationId)) || (blendShapeIdSet.has(sourceId) && geometryById.has(destinationId));
		if (isBlendShapeLink) {
			sourceIdsByTarget.set(destinationId, (sourceIdsByTarget.get(destinationId) ?? []).concat([sourceId]));
		}
	}
	const readSourceIds = (id) => sourceIdsByTarget.get(id) ?? [];
	for (const [geometryId, geometry] of geometryById) {
		const morphTargets = [];
		for (const channelId of readSourceIds(geometryId).flatMap(readSourceIds)) {
			const shapeIds = readSourceIds(channelId);
			if (shapeIds.length === 0) {
				continue;
			}
			const channelRecord = channelRecordById.get(channelId);
			const shapeRecord = shapeById.get(shapeIds[shapeIds.length - 1]);
			const fullWeight = (readChildArray(channelRecord, "FullWeights") ?? [])[shapeIds.length - 1];
			const channel = { meshIndex: morphTable.meshList.length, targetIndex: morphTargets.length, fullWeight: fullWeight > 0 ? fullWeight : DEFAULT_FULL_WEIGHT };
			const percentNode = channelRecord.children.find((child) => child.name === "DeformPercent");
			const percent = readNumberProperty(channelRecord, "DeformPercent", percentNode !== undefined && percentNode.properties.length > 0 ? percentNode.properties[0].value : 0);
			morphTargets.push({
				name: [channelRecord, shapeRecord].map((record) => readFbxObjectName(record.properties[1].value)).find((name) => name !== "") ?? `target${morphTargets.length}`,
				...createShapeDeltas(shapeRecord, geometry),
				weight: percent / channel.fullWeight,
			});
			morphTable.channelById.set(channelId, channel);
		}
		if (morphTargets.length > 0) {
			geometry.morphTargets = morphTargets;
			const nodeIndices = nodeList.map((node, nodeIndex) => node.geometryId === geometryId ? nodeIndex : -1).filter((nodeIndex) => nodeIndex !== -1);
			morphTable.meshList.push({ nodeIndices: nodeIndices, weights: morphTargets.map((morphTarget) => morphTarget.weight) });
		}
	}
	return morphTable;
}

//==============================================================================
// 셰이프의 델타를 코너마다 펼치기. (셰이프가 건드리지 않는 제어점은 0, Normals 가 없거나 수가 안 맞으면 노멀 델타는 null)
//==============================================================================
function createShapeDeltas(shapeRecord, geometry) {
	const vertexDeltas = readChildArray(shapeRecord, "Vertices") ?? [];
	const normalValues = readChildArray(shapeRecord, "Normals");
	const vertexIndices = readChildArray(shapeRecord, "Indexes") ?? System.Array.from({ length: System.Math.floor(vertexDeltas.length / 3) }, (value, index) => index);
	const shapeIndexByVertex = new System.Int32Array(geometry.originalVertexCount).fill(-1);
	vertexIndices.forEach((vertexIndex, shapeIndex) => {
		if (vertexIndex >= 0 && vertexIndex < geometry.originalVertexCount && shapeIndex * 3 + 2 < vertexDeltas.length) {
			shapeIndexByVertex[vertexIndex] = shapeIndex;
		}
	});
	const unweld = (values) => {
		const deltas = new System.Float32Array(geometry.cornerCount * 3);
		for (let cornerIndex = 0; cornerIndex < geometry.cornerCount; ++cornerIndex) {
			const shapeIndex = shapeIndexByVertex[geometry.originalVertexIndices[cornerIndex]];
			if (shapeIndex >= 0) {
				for (let componentIndex = 0; componentIndex < 3; ++componentIndex) {
					deltas[cornerIndex * 3 + componentIndex] = values[shapeIndex * 3 + componentIndex];
				}
			}
		}
		return deltas;
	};
	return { positionDeltas: unweld(vertexDeltas), normalDeltas: normalValues !== null && normalValues.length === vertexDeltas.length ? unweld(normalValues) : null };
}

//==============================================================================
// 스택 하나의 DeformPercent 커브를 가중치 채널로. (메시 노드마다 하나, 키마다 타깃 수만큼의 값, 커브가 없는 타깃은 처음 값 그대로)
//==============================================================================
/**
 * @param { object } morphTable - attachFbxBlendShapes 의 결과.
 * @param { Map<number, number> } curveIdByChannelId - 채널 id → 이 스택의 커브 id.
 * @param { Map<number, object> } curveById - 커브. ({ keyTimes, keyValues })
 * @param { function(number, number): number } sampleCurve - 커브 id 와 시각으로 값 읽기.
 * @param { number } timeUnit - 1 초의 FBX 시간.
 * @returns { object[] } 채널. ({ nodeIndex, path: "weights", times, values })
 * @private
 */
export function createFbxMorphChannels(morphTable, curveIdByChannelId, curveById, sampleCurve, timeUnit) {
	const channelList = [];
	morphTable.meshList.forEach((mesh, meshIndex) => {
		const targetCount = mesh.weights.length;
		const curveList = new System.Array(targetCount).fill(null);
		const timeSet = new System.Set();
		for (const [channelId, curveId] of curveIdByChannelId) {
			const channel = morphTable.channelById.get(channelId);
			const keyTimes = curveById.get(curveId).keyTimes;
			if (channel.meshIndex === meshIndex && keyTimes.length > 0) {
				curveList[channel.targetIndex] = { curveId: curveId, fullWeight: channel.fullWeight };
				keyTimes.forEach((keyTime) => timeSet.add(keyTime));
			}
		}
		if (timeSet.size === 0) {
			return;
		}
		const keyTimes = System.Array.from(timeSet).sort((left, right) => left - right);
		const values = new System.Float32Array(keyTimes.length * targetCount);
		keyTimes.forEach((keyTime, keyIndex) => {
			curveList.forEach((entry, targetIndex) => {
				values[keyIndex * targetCount + targetIndex] = entry !== null ? sampleCurve(entry.curveId, keyTime) / entry.fullWeight : mesh.weights[targetIndex];
			});
		});
		const times = System.Float32Array.from(keyTimes, (keyTime) => keyTime / timeUnit);
		for (const nodeIndex of mesh.nodeIndices) {
			channelList.push({ nodeIndex: nodeIndex, path: "weights", times: times, values: values });
		}
	});
	return channelList;
}

//==============================================================================
// 지오메트리의 모프 타깃 가운데 재질 하나가 쓰는 삼각형의 것. (SkinnedModel.splitFbxCornersByMaterial 이 나눈 부분 메시와 같은 차례)
//==============================================================================
/**
 * @param { object[] } morphTargets - 지오메트리의 모프 타깃.
 * @param { Int32Array } materialIndexPerTriangle - 삼각형마다 머티리얼 번호.
 * @param { number } localMaterialIndex - 부분 메시의 머티리얼 번호.
 * @returns { object[] } 부분 메시의 모프 타깃. ([{ name, positionDeltas, normalDeltas }])
 * @private
 */
export function splitFbxMorphTargets(morphTargets, materialIndexPerTriangle, localMaterialIndex) {
	const isWhole = materialIndexPerTriangle.every((materialIndex) => materialIndex === localMaterialIndex);
	const pick = (deltas) => isWhole || deltas === null ? deltas : deltas.filter((value, index) => materialIndexPerTriangle[System.Math.floor(index / 9)] === localMaterialIndex);
	return morphTargets.map((morphTarget) => ({ name: morphTarget.name, positionDeltas: pick(morphTarget.positionDeltas), normalDeltas: pick(morphTarget.normalDeltas) }));
}

//==============================================================================
// 다른 파일의 가중치 채널을 이 모형의 타깃 차례로. (이름으로 맞춘다, 채널에 없는 타깃은 0, 맞는 이름이 하나도 없으면 null)
//==============================================================================
/**
 * @param { object } channel - createFbxMorphChannels 의 채널.
 * @param { string[] } sourceNameList - 채널이 든 파일의 타깃 이름.
 * @param { string[] } targetNameList - 이 모형의 타깃 이름.
 * @returns { object | null }
 * @private
 */
export function retargetFbxMorphChannel(channel, sourceNameList, targetNameList) {
	const sourceIndices = targetNameList.map((name) => sourceNameList.indexOf(name));
	if (sourceIndices.every((sourceIndex) => sourceIndex === -1)) {
		return null;
	}
	const values = new System.Float32Array(channel.times.length * targetNameList.length);
	for (let valueIndex = 0; valueIndex < values.length; ++valueIndex) {
		const sourceIndex = sourceIndices[valueIndex % targetNameList.length];
		values[valueIndex] = sourceIndex !== -1 ? channel.values[System.Math.floor(valueIndex / targetNameList.length) * sourceNameList.length + sourceIndex] : 0;
	}
	return { nodeIndex: channel.nodeIndex, path: channel.path, times: channel.times, values: values };
}
