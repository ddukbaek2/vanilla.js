//==============================================================================
// 깨진 모형 파일이 페이지를 멈추지 않는지 시험. (node tests/graphics3d/modelfilecheck.test.mjs)
// - 러스트 판 짝: src/graphics3d/modelfilecheck.rs 의 시험들과 fbxloader.rs 의 broken_node_ends_are_errors.
// - 노드의 끝이 앞을 가리키는 FBX, 자식이 고리를 이루는 GLB, 자료보다 긴 접근자, 개수가 어긋난 꼭짓점 속성과 번호는 읽는 때에 오류다.
//==============================================================================
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { checkAccessorByteSize, checkGltfModel, checkIndexRange, checkNodeHierarchy } from "../../src/graphics3d/modelfilecheck.js";
import { SkinnedModel } from "../../src/graphics3d/skinnedmodel.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

const isError = async (callback) => {
	try {
		await callback();
		return false;
	}
	catch (error) {
		return error.message.startsWith("Model file:") || error.message.startsWith("FbxLoader:");
	}
};

// FBX: 노드 셋이 차례로 겹친 파일에서 맨 안쪽의 끝만 바꾼다.
{
	const createFile = (childEnd, depth) => {
		const endOffset = 27 + 14 * depth;
		const file = Buffer.alloc(endOffset + 200);
		file.write("Kaydara FBX Binary  \u0000\u001a\u0000", 0, "latin1");
		file.writeUInt32LE(7400, 23);
		for (let level = 0; level < depth; ++level) {
			file.writeUInt32LE(level + 1 === depth && childEnd !== 0 ? childEnd : endOffset, 27 + level * 14);
			file.writeUInt8(1, 27 + level * 14 + 12);
			file.write("N", 27 + level * 14 + 13);
		}
		return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
	};
	const topNodeList = await new FbxLoader().parseNodeRecords(createFile(0, 3));
	checkEqual(topNodeList[0].children[0].children.length, 1, "바른 끝은 읽는다");
	check(await isError(() => new FbxLoader().parseNodeRecords(createFile(27, 3))), "앞을 가리키는 끝은 오류");
	check(await isError(() => new FbxLoader().parseNodeRecords(createFile(200, 3))), "부모 밖을 가리키는 끝은 오류");
	check(await isError(() => new FbxLoader().parseNodeRecords(createFile(0, 5000))), "너무 깊은 노드는 오류");
}

// FBX: 드문 값의 종류. (Z 는 8비트 정수, B 는 참거짓, c 는 바이트 배열)
{
	const head = Buffer.alloc(27);
	head.write("Kaydara FBX Binary  \u0000\u001a\u0000", 0, "latin1");
	head.writeUInt32LE(7400, 23);
	const property = Buffer.from([0x5a, 200, 0x42, 1, 0x63, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 7, 8]);
	const node = Buffer.alloc(14);
	node.writeUInt32LE(27 + 14 + property.length, 0);
	node.writeUInt32LE(3, 4);
	node.writeUInt32LE(property.length, 8);
	node.writeUInt8(1, 12);
	node.write("N", 13);
	const file = Buffer.concat([head, node, property, Buffer.alloc(200)]);
	const [{ properties }] = await new FbxLoader().parseNodeRecords(new Uint8Array(file).buffer);
	checkEqual(JSON.stringify(properties), JSON.stringify([{ type: "Y", value: 200 }, { type: "C", value: true }, { type: "b", value: [7, 8] }]), "드문 값의 종류");
}

// 노드 계층: 부모가 둘인 노드는 지나가고, 고리와 끝없이 느는 것은 오류.
{
	checkGltfModel({});
	checkNodeHierarchy([[1, 2], [3], [3, 9], []]);
	check(await isError(() => checkNodeHierarchy([[0]])), "자기를 자식으로 둔 노드는 오류");
	check(await isError(() => checkGltfModel({ nodes: [{ children: [1] }, { children: [2] }, { children: [1] }] })), "고리는 오류");
	check(await isError(() => checkNodeHierarchy(Array.from({ length: 64 }, (value, index) => index < 63 ? [index + 1, index + 1] : []))), "겹쳐서 끝없이 느는 자식은 오류");
	const cyclicJson = { scene: 0, scenes: [{ nodes: [0] }], nodes: [{ children: [1] }, { children: [0] }] };
	check(await isError(() => SkinnedModel.createWithoutShaderProgram().interpretContent(cyclicJson, new ArrayBuffer(0))), "고리가 있는 GLB 는 읽는 때에 오류");
}

// 꼭짓점 속성과 번호.
{
	const createJson = (normalCount, normalType, mode) => ({ accessors: [{ type: "VEC3", count: 24 }, { type: normalType, count: normalCount }], meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, mode: mode }] }] });
	checkGltfModel(createJson(24, "VEC3", undefined));
	checkGltfModel(createJson(23, "VEC3", 1));
	check(await isError(() => checkGltfModel(createJson(23, "VEC3", 4))), "개수가 어긋난 노멀은 오류");
	check(await isError(() => checkGltfModel(createJson(24, "VEC2", 4))), "형식이 다른 노멀은 오류");
	checkIndexRange([0, 1, 2], 3);
	check(await isError(() => checkIndexRange([0, 1, 3], 3)), "꼭짓점 수를 넘는 번호는 오류");
	checkAccessorByteSize(1000, 12, 0);
	check(await isError(() => checkAccessorByteSize(4000000000, 12, 2 ** 20)), "자료보다 긴 접근자는 오류");
}

finish("모형 파일의 안전 확인");
