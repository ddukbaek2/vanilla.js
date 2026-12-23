//==============================================================================
// 실행 중 아틀라스의 선반 배치 시험. (node tests/core/dynamicatlas.test.mjs)
// - 정해진 난수로 자리를 4000 번 받고 돌려주며, 받은 자리가 장 안에 있고 서로 겹치지 않는지 본다.
// - 러스트 판 시험(src/core/dynamicatlas.rs)과 같은 차례로 돌려, 받은 자리 모두를 섞은 값이 같은 상수인지 본다. (두 엔진이 같은 자리를 준다)
// - 모두 돌려주면 비고, 온 장짜리 자리를 다시 받을 수 있다. 둘레 두께와 가장 작은 배율의 값도 두 엔진이 같다.
//==============================================================================
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { AtlasShelfPacker, readAtlasMinimumScale, readAtlasPadding } from "../../src/core/graphic/dynamicatlas.js";

const PAGE_SIZE = 512;
const EXPECTED_PLACEMENT_HASH = 3909648519;

let randomState = 12345;
const readRandom = (limit) => {
	randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
	return (randomState >>> 8) % limit;
};

const packer = new AtlasShelfPacker(PAGE_SIZE, PAGE_SIZE);
const liveList = [];
const occupied = new Uint8Array(PAGE_SIZE * PAGE_SIZE);
const fill = (item, expected, value) => {
	for (let y = item.y; y < item.y + item.height; ++y) {
		for (let x = item.x; x < item.x + item.width; ++x) {
			if (occupied[y * PAGE_SIZE + x] !== expected) {
				return false;
			}
			occupied[y * PAGE_SIZE + x] = value;
		}
	}
	return true;
};
let placementHash = 0;
let placedCount = 0;
let rejectedCount = 0;
for (let step = 0; step < 4000; ++step) {
	if (liveList.length > 0 && readRandom(100) < 45) {
		const [item] = liveList.splice(readRandom(liveList.length), 1);
		check(fill(item, 1, 0), "돌려준 자리가 제 것이었다");
		packer.release(item.x, item.y, item.width);
		continue;
	}
	const width = 4 + readRandom(76);
	const height = 4 + readRandom(76);
	const position = packer.allocate(width, height);
	placementHash = (Math.imul(placementHash, 31) + (position !== null ? position.x * 4096 + position.y + 1 : 0)) >>> 0;
	if (position === null) {
		rejectedCount += 1;
		continue;
	}
	const item = { x: position.x, y: position.y, width: width, height: height };
	check(item.x >= 0 && item.y >= 0 && item.x + width <= PAGE_SIZE && item.y + height <= PAGE_SIZE, "장 안에 있다 " + JSON.stringify(item));
	check(fill(item, 0, 1), "겹치지 않는다 " + JSON.stringify(item));
	liveList.push(item);
	placedCount += 1;
}
console.log("받은 자리", placedCount, "없던 때", rejectedCount, "남은 자리", liveList.length, "덮은 몫", (occupied.reduce((sum, value) => sum + value, 0) / occupied.length).toFixed(3), "섞은 값", placementHash);
check(placedCount > 1500 && rejectedCount > 50, "꽉 찬 때까지 돌았다");
checkEqual(placementHash, EXPECTED_PLACEMENT_HASH, "두 엔진이 같은 자리를 준다");
for (const item of liveList) {
	packer.release(item.x, item.y, item.width);
}
check(packer.isEmpty(), "모두 돌려주면 빈다");
checkEqual(JSON.stringify(packer.allocate(PAGE_SIZE, PAGE_SIZE)), JSON.stringify({ x: 0, y: 0 }), "온 장을 다시 받는다");
checkEqual(packer.allocate(1, 1), null, "찬 장은 주지 않는다");
checkEqual(new AtlasShelfPacker(64, 64).allocate(65, 1), null, "장보다 크면 주지 않는다");

checkEqual([readAtlasPadding(8, 8), readAtlasPadding(64, 10), readAtlasPadding(65, 10), readAtlasPadding(20, 256), readAtlasPadding(1024, 1024)].join(), "2,2,3,8,8", "둘레 두께");
checkNear(readAtlasMinimumScale(2), 0.71 / 1.5, 1e-12, "가장 작은 배율");
finish("dynamicatlas");
