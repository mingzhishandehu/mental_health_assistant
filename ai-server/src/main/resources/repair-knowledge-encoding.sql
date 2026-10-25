SET NAMES utf8mb4;
START TRANSACTION;

DELETE FROM knowledge_article;

UPDATE knowledge_category
SET category_name = CASE id
    WHEN 1 THEN '情绪管理'
    WHEN 2 THEN '压力与焦虑'
    WHEN 3 THEN '睡眠健康'
    WHEN 4 THEN '人际关系'
    WHEN 5 THEN '自我成长'
END,
sort_order = id,
status = 1
WHERE id IN (1, 2, 3, 4, 5);

COMMIT;
