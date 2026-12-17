## Problem statement
Чистая функция sum возвращает 0 для любых аргументов.

## Goals
sum(a, b) возвращает арифметическую сумму конечных чисел.

## Non-goals
Нет ввода-вывода, сети, базы данных и доступа к устройствам.

## Actors
Вызывающий код.

## Domain terminology
Sum — чистая функция двух чисел.

## User stories
Вызывающий передаёт 1 и 2 и получает 3.

## Acceptance criteria
sum(1, 2) равно 3. Падающий тест становится зелёным только после реализации.

## Scenarios
Given числа 1 и 2, when вызывается sum, then результат равен 3.

## Error and recovery
Неконечные числа в этой версии не обрабатываются отдельно.

## Security
Нет секретов, PIN, биометрии, команд устройствам и production-действий.

## Data and state
Функция не хранит состояние.

## Observability
Доказательство — exit code команды bun test и текст (fail)/(pass).

## Open questions
Нет.
