-- DBMS Lab 3: joins
SELECT s.name, c.title FROM students s JOIN enrolments e ON e.student_id = s.id JOIN courses c ON c.id = e.course_id;
