//==============================================================================
// 글로 저장한(ASCII) FBX 읽기 시험. (node tests/graphics3d/fbxtext.test.mjs)
// - 러스트 판 짝: src/graphics3d/fbxtext.rs 의 시험들.
// - 1. 같은 파일을 이진과 글로 적어 읽은 중간 표현이 값까지 같다. (시험용 파일과 예제의 마네킹)
// - 2. 값의 꼴: 주석, 줄바꿈, 큰 정수, 지수, nan 과 inf, 따옴표, 나눠 적은 그림.
// - 3. 깨진 파일과 옛 판은 오류다.
//==============================================================================
import assert from "node:assert";
import fs from "node:fs";
import { FbxLoader } from "../../src/graphics3d/fbxloader.js";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { createPatternPng, createTestFbx } from "./fbxfixture.mjs";
import { createRigTable } from "./fbxrigfixture.mjs";
import { encodeTextFbx } from "./fbxtextfixture.mjs";

const toArrayBuffer = (buffer) => new Uint8Array(buffer).buffer;
const parseText = (text) => new FbxLoader().parseNodeRecords(toArrayBuffer(Buffer.from(text)));
const HEADER = "; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\n";

//==============================================================================
// 1. 이진과 같은 중간 표현.
//==============================================================================
const fileTable = {
	"box.fbx": createTestFbx({ imageBytes: createPatternPng() }),
	...createRigTable(),
	"mannequin.fbx": fs.readFileSync(new URL("../../examples/ancientmountain/assets/mannequin.fbx", import.meta.url)),
};
for (const [name, bytes] of Object.entries(fileTable)) {
	const binaryScene = await new FbxLoader().parse(toArrayBuffer(bytes));
	const textBytes = encodeTextFbx(await new FbxLoader().parseNodeRecords(toArrayBuffer(bytes)));
	const textScene = await new FbxLoader().parse(toArrayBuffer(textBytes));
	let message = "";
	try {
		assert.deepStrictEqual(textScene, binaryScene);
	}
	catch (error) {
		message = error.message.slice(0, 600);
	}
	checkEqual(message, "", `${name}: 이진과 글의 중간 표현`);
	check(binaryScene.nodeList.length > 0, `${name}: 노드가 있다`);
}

//==============================================================================
// 2. 값의 꼴.
//==============================================================================
{
	const nodeList = await parseText(`\ufeff${HEADER}
Values: 1, -2.5,"a;b { &quot;c&quot; }" , 9007199254740993,-9223372036854775808 ,Y,F,L, 1e-3 ; 주석: "x"
Next:
Array: *5 {
	a: 1,2 ; 주석
,3e2,-0,4
}
Whole: *3 { a: 1,-2,46186158000 }
Empty: *0 {
}
Odd: *8 { a: nan,-nan(ind),1.#QNAN0,-1.#NAN,2.#IND12,inf,-1.#INF,.5 }
Outer: "x" { Inner: 7 { } Last: 8 }
Objects:  {
	Model: 10, "Model::a::b", "Mesh" {
	}
	Video: 11, "Video::", "Clip" {
		Content: ,
"AQID",
"BA==",
"BQY="
	}
	Video: 12, "plain", "Clip" {
		Content: ,
	}
}
`);
	const find = (name) => nodeList.find((node) => node.name === name);
	checkEqual(JSON.stringify(find("Values").properties, (key, value) => typeof value === "bigint" ? `${value}n` : value), JSON.stringify([
		{ type: "L", value: 1 }, { type: "D", value: -2.5 }, { type: "S", value: "a;b { \"c\" }" }, { type: "L", value: "9007199254740993n" }, { type: "L", value: "-9223372036854775808n" },
		{ type: "C", value: true }, { type: "C", value: false }, { type: "S", value: "L" }, { type: "D", value: 0.001 },
	]), "값의 종류");
	checkEqual(find("Next").properties.length, 0, "값이 없는 노드");
	assert.deepStrictEqual(find("Array").properties, [{ type: "d", value: [1, 2, 300, 0, 4] }]);
	assert.deepStrictEqual(find("Whole").properties, [{ type: "l", value: [1, -2, 46186158000] }]);
	assert.deepStrictEqual(find("Empty").properties, [{ type: "l", value: [] }]);
	assert.deepStrictEqual(find("Odd").properties, [{ type: "d", value: [NaN, NaN, NaN, NaN, NaN, Infinity, -Infinity, 0.5] }]);
	checkEqual(find("Outer").children.map((node) => `${node.name} ${node.properties[0].value}`).join(), "Inner 7,Last 8", "한 줄에 적은 자식");
	const [model, video, plain] = find("Objects").children;
	checkEqual(model.properties[1].value, "a::b\u0000\u0001Model", "오브젝트의 이름");
	checkEqual([...video.children[0].properties[0].value].join(), "1,2,3,4,5,6", "나눠 적은 그림");
	checkEqual(`${plain.properties[1].value} ${plain.children[0].properties[0].value.length}`, "plain 0", "빈 그림");
}

//==============================================================================
// 3. 오류.
//==============================================================================
for (const [name, text] of [
	["닫지 않은 노드", `${HEADER}Objects:  {\n\tModel: 1`],
	["닫지 않은 배열", `${HEADER}Array: *3 { a: 1,2`],
	["닫지 않은 따옴표", `${HEADER}Name: "abc`],
	["개수보다 짧은 배열", `${HEADER}Array: *4000000000 { a: 1,2 }`],
	["수가 아닌 배열", `${HEADER}Array: *1 { a: b }`],
	["모르는 수", `${HEADER}Array: *1 { a: 1.#NOPE }`],
	["개수가 없는 배열", `${HEADER}Array: * { a: 1 }`],
	["이름이 없는 노드", `${HEADER}1, 2, 3`],
	["남는 괄호", `${HEADER}}`],
	["너무 깊은 노드", `${HEADER}${"N: { ".repeat(5000)}`],
	["옛 판", "; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\n"],
	["FBX 가 아닌 글", "hello"],
]) {
	const message = await new FbxLoader().parse(toArrayBuffer(Buffer.from(text))).then(() => "", (error) => error.message);
	check(message.startsWith("FbxLoader:"), `${name}: ${message}`);
}

{
	const oldBytes = createTestFbx();
	oldBytes.writeUInt32LE(6100, 23);
	const message = await new FbxLoader().parse(toArrayBuffer(oldBytes)).then(() => "", (error) => error.message);
	checkEqual(message, "FbxLoader: FBX older than 7.0 is not supported.", "이진으로 저장한 옛 판");
}

finish("글로 저장한 FBX");
