//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// FBX 레코드의 이름과 Properties70 읽기. (안쪽용, FbxLoader 와 그 옆 모듈들이 부른다, 러스트 판 src/graphics3d/fbxproperty.rs 와 같은 차례)
// - Properties70 의 칸은 P: 이름, 타입, 레이블, 플래그, 값... 이다.
//==============================================================================


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 오브젝트 이름 읽기. (바이너리 FBX 의 "이름\u0000\u0001종류" 꼴에서 종류 꼬리를 뗀다, "Take 001\u0000\u0001AnimStack" 은 "Take 001")
// - three.js FBXLoader(BinaryReader.getString 이 첫 널 바이트에서 자른다)와 Assimp(FBXDocument 가 "종류::이름" 으로 바꾸고
//   FBXConverter 가 "Model::", "AnimStack::" 를 뗀다)도 같은 이름을 낸다.
//==============================================================================
/**
 * @param { string } fbxName FBX 오브젝트의 두 번째 프로퍼티 글.
 * @returns { string } 종류 꼬리를 뗀 이름. (꼬리가 없으면 그대로)
 * @private
 */
export function readFbxObjectName(fbxName) {
	const separatorIndex = fbxName.indexOf("\u0000");
	return separatorIndex !== -1 ? fbxName.substring(0, separatorIndex) : fbxName;
}

//==============================================================================
// Properties70 레코드의 벡터 값 읽기. (P: 이름, 타입, 레이블, 플래그, x, y, z, 모자라면 null)
//==============================================================================
/**
 * @param { object } propertyRecord
 * @returns { number[] | null }
 * @private
 */
export function readPropertyVector(propertyRecord) {
	const properties = propertyRecord.properties;
	if (properties.length < 7) {
		return null;
	}
	const vector = [properties[4].value, properties[5].value, properties[6].value];
	for (const component of vector) {
		if (typeof component !== "number") {
			return null;
		}
	}
	return vector;
}

//==============================================================================
// Properties70 의 레코드 찾기. (없으면 undefined)
//==============================================================================
/**
 * @param { object | undefined } record - 오브젝트의 레코드.
 * @param { string } name - 칸의 이름.
 * @returns { object | undefined }
 * @private
 */
export function findProperty(record, name) {
	const properties70Node = record !== undefined ? record.children.find((child) => child.name === "Properties70") : undefined;
	return properties70Node !== undefined ? properties70Node.children.find((child) => child.properties.length > 0 && child.properties[0].value === name) : undefined;
}

//==============================================================================
// Properties70 의 벡터. (없으면 처음 값)
//==============================================================================
/**
 * @param { object | undefined } record - 오브젝트의 레코드.
 * @param { string } name - 칸의 이름.
 * @param { number[] } defaultVector - 처음 값.
 * @returns { number[] }
 * @private
 */
export function readVectorProperty(record, name, defaultVector) {
	const property = findProperty(record, name);
	const vector = property !== undefined ? readPropertyVector(property) : null;
	return vector !== null ? vector : defaultVector;
}

//==============================================================================
// Properties70 의 수. (없으면 처음 값)
//==============================================================================
/**
 * @param { object | undefined } record - 오브젝트의 레코드.
 * @param { string } name - 칸의 이름.
 * @param { number } defaultValue - 처음 값.
 * @returns { number }
 * @private
 */
export function readNumberProperty(record, name, defaultValue) {
	const property = findProperty(record, name);
	return property !== undefined && property.properties.length > 4 && typeof property.properties[4].value === "number" ? property.properties[4].value : defaultValue;
}

//==============================================================================
// 자식 레코드의 배열. (Indexes, Vertices 같은 것, 없으면 null)
//==============================================================================
/**
 * @param { object } record - 오브젝트의 레코드.
 * @param { string } name - 자식의 이름.
 * @returns { number[] | null }
 * @private
 */
export function readChildArray(record, name) {
	const child = record.children.find((node) => node.name === name);
	return child !== undefined && child.properties.length > 0 && System.Array.isArray(child.properties[0].value) ? child.properties[0].value : null;
}
