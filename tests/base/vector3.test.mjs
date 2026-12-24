//==============================================================================
// Vector3 와 [x, y, z] 배열 바꾸기 시험. (node tests/base/vector3.test.mjs)
// - 러스트 판 짝: src/base/vector3.rs 의 converts_from_and_to_array.
//==============================================================================
import { Matrix4 } from "../../src/base/matrix4.js";
import { Vector3 } from "../../src/base/vector3.js";

let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new Error("시험 실패: " + message);
	}
}

const vector = Vector3.create(-0.4, -1, 0.1);
check(Vector3.from(vector) === vector, "Vector3 는 그대로");
const fromArray = Vector3.from([-0.4, -1, 0.1]);
check(fromArray instanceof Vector3 && fromArray.equals(vector), "배열에서");
check(Vector3.from(new Float64Array([-0.4, -1, 0.1])).equals(vector), "형식 배열에서");
check(Vector3.from({ x: -0.4, y: -1, z: 0.1 }).equals(vector), "x, y, z 칸이 있는 객체에서");
const array = vector.toArray();
check(Array.isArray(array) && array.length === 3 && array[0] === -0.4 && array[1] === -1 && array[2] === 0.1, "배열로");
array[0] = 5;
check(vector.x === -0.4, "배열은 사본");
for (const value of [undefined, null, 3, "1,2,3", {}, [], [1, 2], ["1", "2", "3"]]) {
	let message = "";
	try {
		Vector3.from(value);
	}
	catch (error) {
		message = error.message;
	}
	check(message === "Vector3: expected a Vector3 or an [x, y, z] array.", "받지 않는 값 " + JSON.stringify(value) + ": " + message);
}
const vectorMatrix = Matrix4.createLookAt(Vector3.create(1, 2, 5), Vector3.create(0, 1, 0), Vector3.up());
const arrayMatrix = Matrix4.createLookAt([1, 2, 5], [0, 1, 0], [0, 1, 0]);
check(vectorMatrix.getElements().every((value, index) => value === arrayMatrix.getElements()[index]), "보기 행렬이 비트까지 같음");

console.log("vector3 시험 " + checkCount + " 개 통과");
