//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 모형 파일의 안전 확인. (안쪽용, SkinnedModel 과 GLB 메시 읽기가 부른다, 러스트 판 src/graphics3d/modelfilecheck.rs)
// - 깨진 파일이나 잘못 저장한 파일이 페이지를 멈추거나 메모리를 다 쓰지 않게, 읽는 때에 오류로 알린다.
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 자료가 버퍼에 없는 접근자(0 으로 채우는 것, 희소 접근자)의 한도. (바이트)
const ACCESSOR_MAXIMUM_BYTE_SIZE = 2 ** 28;
// 노드를 뿌리부터 도는 걸음의 한도. (자식이 부모를 여럿 두면 걸음이 노드 수보다 많다)
const HIERARCHY_MAXIMUM_VISIT_COUNT = 2 ** 20;
// 엔진이 읽는 꼭짓점 속성과 그 형식. (glTF 명세 3.7.2.1)
const ATTRIBUTE_TYPE_LIST = [["POSITION", "VEC3"], ["NORMAL", "VEC3"], ["TEXCOORD_0", "VEC2"], ["TEXCOORD_1", "VEC2"], ["JOINTS_0", "VEC4"], ["WEIGHTS_0", "VEC4"]];


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 접근자의 크기 확인. (자료보다 많은 개수를 적은 파일이면 오류, 메모리를 잡기 전에 부른다)
//==============================================================================
/**
 * @param { number } count 요소 수.
 * @param { number } elementByteSize 요소 하나의 바이트.
 * @param { number } binaryByteLength 바이너리 덩어리의 바이트.
 */
export function checkAccessorByteSize(count, elementByteSize, binaryByteLength) {
	if (count * elementByteSize > System.Math.max(ACCESSOR_MAXIMUM_BYTE_SIZE, binaryByteLength)) {
		throw new System.Error(`Model file: an accessor with ${count} elements is too long.`);
	}
}

//==============================================================================
// 꼭짓점 번호 확인. (꼭짓점 수를 넘는 번호가 있으면 오류)
//==============================================================================
/**
 * @param { ArrayLike<number> } indices 꼭짓점 번호.
 * @param { number } vertexCount 꼭짓점 수.
 */
export function checkIndexRange(indices, vertexCount) {
	for (let index = 0; index < indices.length; ++index) {
		if (!(indices[index] < vertexCount)) {
			throw new System.Error("Model file: an index is past the last vertex.");
		}
	}
}

//==============================================================================
// 노드 계층 확인. (자식 목록이 고리를 이루거나, 부모를 여럿 둔 노드가 겹쳐 걸음이 끝없이 늘면 오류)
// - 없는 노드를 가리키는 번호는 세지 않는다.
//==============================================================================
/**
 * @param { number[][] } childrenList 노드마다의 자식 번호 목록.
 */
export function checkNodeHierarchy(childrenList) {
	const nodeCount = childrenList.length;
	const isNodeIndex = (childIndex) => System.Number.isInteger(childIndex) && childIndex >= 0 && childIndex < nodeCount;
	const parentCounts = new System.Array(nodeCount).fill(0);
	for (const childIndices of childrenList) {
		for (const childIndex of childIndices) {
			if (isNodeIndex(childIndex)) {
				parentCounts[childIndex] += 1;
			}
		}
	}
	const visitCounts = parentCounts.map((parentCount) => parentCount === 0 ? 1 : 0);
	const waitingList = [];
	for (let nodeIndex = 0; nodeIndex < nodeCount; ++nodeIndex) {
		if (parentCounts[nodeIndex] === 0) {
			waitingList.push(nodeIndex);
		}
	}
	let checkedCount = 0;
	let visitTotal = 0;
	while (waitingList.length > 0) {
		const nodeIndex = waitingList.pop();
		checkedCount += 1;
		visitTotal += visitCounts[nodeIndex];
		for (const childIndex of childrenList[nodeIndex]) {
			if (!isNodeIndex(childIndex)) {
				continue;
			}
			visitCounts[childIndex] += visitCounts[nodeIndex];
			parentCounts[childIndex] -= 1;
			if (parentCounts[childIndex] === 0) {
				waitingList.push(childIndex);
			}
		}
	}
	if (checkedCount < nodeCount) {
		throw new System.Error("Model file: the node hierarchy has a cycle.");
	}
	if (visitTotal > System.Math.max(HIERARCHY_MAXIMUM_VISIT_COUNT, nodeCount)) {
		throw new System.Error("Model file: too many nodes share children.");
	}
}

//==============================================================================
// glTF JSON 확인. (노드 계층과 삼각형 프리미티브의 꼭짓점 자료)
//==============================================================================
/**
 * @param { object } json glTF JSON.
 */
export function checkGltfModel(json) {
	const nodeList = System.Array.isArray(json.nodes) ? json.nodes : [];
	checkNodeHierarchy(nodeList.map((node) => System.Array.isArray(node.children) ? node.children : []));
	for (const mesh of System.Array.isArray(json.meshes) ? json.meshes : []) {
		for (const primitive of System.Array.isArray(mesh.primitives) ? mesh.primitives : []) {
			checkGltfPrimitive(json, primitive);
		}
	}
}

//==============================================================================
// 프리미티브 하나의 꼭짓점 자료 확인. (glTF 명세대로 속성마다 형식이 맞고 개수가 POSITION 과 같다, 아니면 다른 꼭짓점이나 자료 밖을 읽는다)
// - 삼각형이 아니거나 POSITION 이 없는 것은 그리지 않으므로 보지 않는다. 없는 접근자를 가리켜도 오류다.
//==============================================================================
/**
 * @param { object } json glTF JSON.
 * @param { object } primitive glTF 프리미티브.
 */
function checkGltfPrimitive(json, primitive) {
	const attributes = primitive.attributes || {};
	const accessorList = json.accessors || [];
	const positionAccessor = accessorList[attributes.POSITION];
	if (positionAccessor === undefined || (primitive.mode !== undefined && primitive.mode !== 4)) {
		return;
	}
	for (const [name, typeName] of ATTRIBUTE_TYPE_LIST) {
		if (attributes[name] === undefined) {
			continue;
		}
		const accessor = accessorList[attributes[name]];
		if (accessor === undefined || accessor.type !== typeName || accessor.count !== positionAccessor.count) {
			throw new System.Error(`Model file: the vertex attribute ${name} does not match its vertices.`);
		}
	}
}
